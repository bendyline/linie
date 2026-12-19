<?php
declare(strict_types=1);

require __DIR__ . '/../src/database.php';
require __DIR__ . '/../src/html.php';
require __DIR__ . '/../src/staff.php';

requireStaff();

$search = is_string($_GET['search'] ?? null) ? trim($_GET['search']) : '';
$tickets = database()->prepare('SELECT id, email, subject FROM tickets WHERE subject LIKE ? ORDER BY id DESC LIMIT 100');
$tickets->execute(['%' . addcslashes($search, '%_\\') . '%']);
?>
<!doctype html>
<title>Questions</title>
<form><input type="search" name="search" value="<?= escape($search) ?>"></form>
<table>
<?php foreach ($tickets as $ticket): ?>
  <tr>
    <td><a href="/ticket.php?id=<?= (int) $ticket['id'] ?>"><?= (int) $ticket['id'] ?></a></td>
    <td><?= escape($ticket['email']) ?></td>
    <td><?= highlight(escape($ticket['subject']), $search) ?></td>
  </tr>
<?php endforeach ?>
</table>
