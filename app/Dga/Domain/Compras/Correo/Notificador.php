<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Correo;

use Dga\Db;

/** cmp_notificar_rol: encola el mismo correo a todos los participantes ACTIVOS que tengan un rol del directorio. */
final class Notificador
{
    /** @return int cuántos participantes recibieron el correo */
    public static function rol(Db $db, ?string $folio, string $rol, string $asunto, string $html, string $tipo): int
    {
        $n = 0;
        $filas = $db->todos('SELECT nombre, correo FROM cmp_participantes WHERE activo = 1 AND JSON_CONTAINS(roles, ?) ORDER BY nombre, id', [json_encode($rol)]);
        foreach ($filas as $p) {
            Outbox::encolar($db, (string) $p['correo'], (string) $p['nombre'], $asunto, $html, $tipo, $folio);
            $n++;
        }
        return $n;
    }
}
