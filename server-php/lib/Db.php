<?php
// SVdrivers PHP — подключение к БД (PDO + MySQL).
// Единственный поддерживаемый движок — MySQL 8+ (IIS + MySQL в проде).
// Эталонный SQL репозиториев и database/schema.mysql.sql пишется под MySQL.

require_once __DIR__ . '/../config/config.php';

class Db
{
    private static ?PDO $pdo = null;

    public static function pdo(): PDO
    {
        if (self::$pdo !== null) return self::$pdo;

        $opts = [
            PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES   => false,
        ];

        $dsn = sprintf(
            'mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
            $GLOBALS['SVDRIVERS_DB_HOST'],
            $GLOBALS['SVDRIVERS_DB_PORT'],
            $GLOBALS['SVDRIVERS_DB_NAME']
        );
        self::$pdo = new PDO($dsn, $GLOBALS['SVDRIVERS_DB_USER'], $GLOBALS['SVDRIVERS_DB_PASS'], $opts);
        return self::$pdo;
    }

    public static function run(string $sql, array $params = []): \PDOStatement
    {
        $st = self::pdo()->prepare($sql);
        $st->execute($params);
        return $st;
    }

    public static function one(string $sql, array $params = []): ?array
    {
        $row = self::run($sql, $params)->fetch();
        return $row === false ? null : $row;
    }

    public static function all(string $sql, array $params = []): array
    {
        return self::run($sql, $params)->fetchAll();
    }
}
