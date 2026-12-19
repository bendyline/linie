<?php
declare(strict_types=1);

require __DIR__ . '/../src/database.php';

function e(string $text): string
{
    return htmlspecialchars($text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

$query = is_string($_GET['q'] ?? null) ? mb_substr(trim($_GET['q']), 0, 100) : '';
$statement = database()->prepare('SELECT id, title FROM articles WHERE title LIKE ? ORDER BY title LIMIT 50');
$statement->execute(['%' . addcslashes($query, '%_\\') . '%']);
?>
<!doctype html>
<title>Search</title>
<form action="/search.php">
  <input type="search" name="q" value="<?= strip_tags($query) ?>">
  <button>Search</button>
</form>
<ul>
<?php foreach ($statement as $article): ?>
  <li><a href="/article.php?id=<?= (int) $article['id'] ?>"><?= e($article['title']) ?></a></li>
<?php endforeach ?>
</ul>
