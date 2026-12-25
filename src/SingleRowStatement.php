<?php
declare(strict_types=1);

namespace PenguLab;

use PDO;
use PDOStatement;

/**
 * fetch() and fetchColumn() read exactly one row everywhere in PenguLab; lists use fetchAll().
 *
 * A statement that is not read to its end keeps its read transaction open. If another
 * process writes in the meantime, the next write on this connection fails at once with
 * "database is locked" - busy_timeout does not apply. So the cursor is closed right away.
 */
final class SingleRowStatement extends PDOStatement
{
    protected function __construct() {}

    public function fetch(int $mode = PDO::FETCH_DEFAULT, int $cursorOrientation = PDO::FETCH_ORI_NEXT, int $cursorOffset = 0): mixed
    {
        $row = parent::fetch($mode, $cursorOrientation, $cursorOffset);
        $this->closeCursor();
        return $row;
    }

    public function fetchColumn(int $column = 0): mixed
    {
        $value = parent::fetchColumn($column);
        $this->closeCursor();
        return $value;
    }
}
