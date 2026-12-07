export const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);

export const renderCommentsHtml = (
  comments: readonly Readonly<{ author: string; content: string }>[],
): string =>
  `<ul>${comments.map((comment) =>
    `<li><b>${escapeHtml(comment.author)}</b> ${escapeHtml(comment.content)}</li>`
  ).join("")}</ul>`;
