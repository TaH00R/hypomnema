/** Where a link may lead. The same rule as `is_valid_link` in Rust. */
export const isValidLink = (href: string): boolean =>
  !/[\s\p{Cc}]/u.test(href) &&
  (/^(https?:\/\/|mailto:)./i.test(href) || /^page:[A-Za-z0-9_-]{1,64}$/.test(href));
