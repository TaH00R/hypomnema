//! Turns Markdown notes into lessons. Reads nothing by itself: the caller gives the texts of
//! the notes and the paths of everything beside them. The notes are never changed.

mod convert;
mod import;

pub use convert::{Converted, Surroundings, convert};
pub use import::{Import, ImportError, Notes, Picture, Problem, import_notes};
