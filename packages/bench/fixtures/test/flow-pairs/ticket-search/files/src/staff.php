<?php
declare(strict_types=1);

/** Sends visitors away who did not sign in. The staff portal does that, and shares its sessions with us. */
function requireStaff(): void
{
    session_start(['cookie_secure' => true, 'cookie_httponly' => true, 'cookie_samesite' => 'Lax']);
    if (!isset($_SESSION['staff_id'])) {
        header('Location: https://staff.example.com/sign-in');
        exit;
    }
}
