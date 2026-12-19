export async function showComments(articleId) {
  const response = await fetch('/api/articles/' + encodeURIComponent(articleId) + '/comments');
  const comments = await response.json();
  const list = document.querySelector('#comments');
  for (const comment of comments) {
    const item = document.createElement('li');
    const author = document.createElement('b');
    author.textContent = comment.author;
    item.append(author, ' ', comment.text);
    list.append(item);
  }
}
