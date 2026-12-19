<?php
declare(strict_types=1);

const PAGES = [
    'prices' => ['Prices', 'prices.php'],
    'hours' => ['Opening hours', 'hours.php'],
    'route' => ['How to find us', 'route.php'],
];

$name = $_GET['page'] ?? 'prices';
if (!is_string($name) || !array_key_exists($name, PAGES)) {
    http_response_code(404);
    exit('There is no such page');
}
[$title, $file] = PAGES[$name];
?>
<!doctype html>
<title><?= htmlspecialchars($title) ?></title>
<nav>
<?php foreach (PAGES as $key => [$label]): ?>
  <a href="?page=<?= urlencode($key) ?>"<?= $key === $name ? ' aria-current="page"' : '' ?>><?= htmlspecialchars($label) ?></a>
<?php endforeach ?>
</nav>
<main><?php include __DIR__ . '/../pages/' . $file ?></main>
