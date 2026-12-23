<?php
declare(strict_types=1);

require __DIR__ . '/../src/database.php';

/** Takes a question from anyone. */
$email = filter_var($_POST['email'] ?? null, FILTER_VALIDATE_EMAIL);
$subject = $_POST['subject'] ?? null;
$question = $_POST['question'] ?? null;
if (!$email || !is_string($subject) || !is_string($question) || trim($subject) === '') {
    http_response_code(400);
    exit('Please fill in every field.');
}
database()
    ->prepare('INSERT INTO tickets (email, subject, question) VALUES (?, ?, ?)')
    ->execute([$email, mb_substr($subject, 0, 200), mb_substr($question, 0, 10000)]);
echo 'Thank you. We will write to you soon.';
