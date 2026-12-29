//! Passes messages between people who edit the same page. It does not read or keep them:
//! every browser has the whole page, and GitHub has what was saved (D27).

use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex, MutexGuard,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use axum::extract::ws::{Message, Utf8Bytes, WebSocket};
use serde_json::json;
use tokio::{sync::mpsc, time::Instant};

/// Holds one attached picture or video.
pub const MAX_MESSAGE: usize = 30 * 1024 * 1024;
const MAX_PEOPLE: usize = 20;
const MAX_ROOMS: usize = 1000;
/// Places one account can take, in all rooms together.
const MAX_SEATS: usize = 10;
/// Someone this far behind is disconnected. Their browser comes back and catches up.
const MAX_WAITING: usize = 256;
const MAX_WAITING_BYTES: usize = 40 * 1024 * 1024;
/// Then the browser comes back, and whether they may still change the repository is checked.
const MAX_STAY: Duration = Duration::from_secs(60 * 60);
const PING: Duration = Duration::from_secs(25);

#[derive(Default)]
pub struct Rooms(Mutex<HashMap<String, Room>>);

struct Room {
    /// Names the shared document. Two documents made separately must never be merged, because
    /// that would double every paragraph. So who comes later takes the document of this name.
    lineage: String,
    people: HashMap<u64, Person>,
    next: u64,
}

struct Person {
    login: String,
    inbox: mpsc::Sender<Message>,
    /// Bytes in the inbox.
    waiting: Arc<AtomicUsize>,
}

pub struct Seat {
    id: u64,
    lineage: String,
    others: usize,
    inbox: mpsc::Receiver<Message>,
    waiting: Arc<AtomicUsize>,
}

impl Rooms {
    /// `lineage` names the document that the browser would bring to an empty room. Returns
    /// `None` if there is no space.
    pub fn enter(&self, room: &str, login: &str, lineage: String) -> Option<Seat> {
        let mut rooms = self.lock();
        let people = rooms.values().flat_map(|room| room.people.values());
        if people.filter(|person| person.login == login).count() >= MAX_SEATS {
            return None;
        }
        if !rooms.contains_key(room) && rooms.len() >= MAX_ROOMS {
            return None;
        }
        let room = rooms.entry(room.to_owned()).or_insert_with(|| Room {
            lineage,
            people: HashMap::new(),
            next: 0,
        });
        if room.people.len() >= MAX_PEOPLE {
            return None;
        }
        let (sender, inbox) = mpsc::channel(MAX_WAITING);
        let waiting = Arc::new(AtomicUsize::new(0));
        let id = room.next;
        room.next += 1;
        let others = room.people.len();
        let person = Person {
            login: login.to_owned(),
            inbox: sender,
            waiting: waiting.clone(),
        };
        room.people.insert(id, person);
        Some(Seat {
            id,
            lineage: room.lineage.clone(),
            others,
            inbox,
            waiting,
        })
    }

    fn send(&self, room: &str, from: u64, message: &Message) {
        if let Some(room) = self.lock().get_mut(room) {
            // Dropping the sender ends the connection of who is too slow.
            room.people.retain(|&id, person| {
                if id == from {
                    return true;
                }
                let waiting = person.waiting.fetch_add(size(message), Ordering::Relaxed);
                waiting <= MAX_WAITING_BYTES && person.inbox.try_send(message.clone()).is_ok()
            });
        }
    }

    pub fn leave(&self, room: &str, id: u64) {
        let mut rooms = self.lock();
        if let Some(people) = rooms.get_mut(room).map(|room| &mut room.people) {
            people.remove(&id);
            if people.is_empty() {
                rooms.remove(room);
            }
        }
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<String, Room>> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

fn size(message: &Message) -> usize {
    match message {
        Message::Binary(bytes) => bytes.len(),
        _ => 0,
    }
}

/// Runs until one side leaves.
pub async fn sit(rooms: &Rooms, room: &str, login: &str, mut seat: Seat, mut socket: WebSocket) {
    let hello = json!({ "login": login, "lineage": seat.lineage, "others": seat.others });
    let hello = Message::Text(Utf8Bytes::from(hello.to_string()));
    let end = Instant::now() + MAX_STAY;
    if socket.send(hello).await.is_ok() {
        loop {
            tokio::select! {
                message = socket.recv() => match message {
                    Some(Ok(message @ Message::Binary(_))) => rooms.send(room, seat.id, &message),
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                    _ => break,
                },
                message = seat.inbox.recv() => match message {
                    Some(message) => {
                        let size = size(&message);
                        if socket.send(message).await.is_err() {
                            break;
                        }
                        seat.waiting.fetch_sub(size, Ordering::Relaxed);
                    }
                    None => break,
                },
                // Finds connections that ended without a word.
                () = tokio::time::sleep(PING) => {
                    if socket.send(Message::Ping(Default::default())).await.is_err() {
                        break;
                    }
                }
                () = tokio::time::sleep_until(end) => break,
            }
        }
    }
    rooms.leave(room, seat.id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_room_keeps_its_document_until_everyone_left() {
        let rooms = Rooms::default();
        let first = rooms.enter("a", "ada", "one".into()).unwrap();
        let second = rooms.enter("a", "ada", "two".into()).unwrap();
        assert_eq!((first.others, second.others), (0, 1));
        assert_eq!(second.lineage, "one");
        rooms.leave("a", first.id);
        assert_eq!(rooms.enter("a", "ada", "x".into()).unwrap().lineage, "one");
        rooms.leave("a", second.id);
        rooms.leave("a", 2);
        assert_eq!(
            rooms.enter("a", "ada", "three".into()).unwrap().lineage,
            "three"
        );
    }

    #[test]
    fn messages_stay_in_their_room_and_slow_people_are_let_go() {
        let rooms = Rooms::default();
        let from = rooms.enter("a", "ada", String::new()).unwrap();
        let mut to = rooms.enter("a", "ada", String::new()).unwrap();
        let mut elsewhere = rooms.enter("b", "bob", String::new()).unwrap();
        let message = Message::Binary(vec![1].into());
        rooms.send("a", from.id, &message);
        assert_eq!(to.inbox.try_recv().unwrap(), message);
        assert!(elsewhere.inbox.try_recv().is_err());
        for _ in 0..=MAX_WAITING {
            rooms.send("a", from.id, &message);
        }
        for _ in 0..MAX_WAITING {
            to.inbox.try_recv().unwrap();
        }
        assert!(to.inbox.is_closed() || to.inbox.try_recv().is_err());
        assert_eq!(rooms.enter("a", "ada", String::new()).unwrap().others, 1);
    }

    #[test]
    fn rooms_have_a_limit() {
        let rooms = Rooms::default();
        let seats: Vec<_> = (0..MAX_PEOPLE)
            .map(|i| rooms.enter("a", &i.to_string(), String::new()).unwrap())
            .collect();
        assert!(rooms.enter("a", "ada", String::new()).is_none());
        rooms.leave("a", seats[0].id);
        assert!(rooms.enter("a", "ada", String::new()).is_some());
        for i in 1..MAX_SEATS {
            assert!(rooms.enter(&i.to_string(), "ada", String::new()).is_some());
        }
        assert!(rooms.enter("z", "ada", String::new()).is_none());
        assert!(rooms.enter("z", "bob", String::new()).is_some());
    }
}
