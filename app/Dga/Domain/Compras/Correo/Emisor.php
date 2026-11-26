<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Correo;

use Dga\Clock;
use Dga\Config;
use Dga\Db;
use Dga\Log;

/**
 * Emisor de correos de Compras (reemplaza a la Edge Function `enviar-correos` + las funciones cmp_correos_* de Supabase).
 * Lo invoca `php artisan dga:enviar-correos` (scheduler de Laravel, cada minuto; ver routes/console.php). Toma los correos
 * `pendiente` de cmp_notificaciones y los envía con el correo de Laravel (Illuminate\Mail → Symfony Mailer, mailer `smtp` de
 * config/mail.php; el puente es la clase Transporte). Mismas reglas que 017_emisor_correos.sql y la Edge Function:
 *
 *   - RECLAMO atómico pendiente -> enviando (UPDATE ... WHERE estado='pendiente'; sin SKIP LOCKED: sirve en MySQL 5.7/8 y MariaDB).
 *   - Dominios permitidos (cmp_config.correo_dominios_permitidos + copias_respaldo): lista vacía = NO se envía nada.
 *   - Límite diario (correo_limite_diario, día de America/Mexico_City): cuenta los correos `enviando` + `enviado` de hoy.
 *   - Antigüedad máxima (correo_max_antiguedad_horas): un pendiente más viejo pasa a `error` «Vencido».
 *   - Intentos máximos (correo_max_intentos) con retroceso exponencial (2, 4, 8... min, tope 60) entre reintentos.
 *   - Atascados en `enviando` (> 10 min): por omisión pasan a `error` «Envío sin confirmar» (no se sabe si salió; igual que la
 *     Edge Function con SMTP). Con smtp.atascados_accion = 'reintentar' vuelven a `pendiente`.
 *   - Copias de respaldo: las ENCOLA el Outbox (cada copia es una fila con para_nombre «Copia de respaldo» y asunto «[Copia] …»);
 *     aquí solo se permiten sus direcciones y se BLOQUEA toda copia (o toda dirección que solo está permitida por ser de
 *     respaldo) que lleve liga de aprobación (tipo autorizacion* o una liga /compras/aprobar/…).
 *   - `simulado`, `enviado` y `error` nunca se tocan. `alerta_seguridad` sigue la misma ruta que cualquier otro tipo.
 *
 * Fallas de CONEXIÓN o de CONFIGURACIÓN (no hay red, TLS no confiable, usuario/clave rechazados, remitente rechazado) no son
 * culpa de un correo: se suspende la corrida (código 2), el lote se libera a `pendiente` SIN gastar el intento y el
 * correo sigue esperando (hasta su antigüedad máxima). Los errores por correo sí gastan intento: 4xx/caída -> reintento con
 * retroceso; 5xx o dato inválido -> `error`.
 */
final class Emisor
{
    public const MAX_LOTE = 25;
    private const MAX_LOTES_POR_CORRIDA = 200;

    private string $instancia;
    private int $numLote = 0;
    /** @var callable|null */
    private $salida;
    /** @var array<string,mixed> */
    private array $res = [];
    private bool $actividad = false;
    /** @var array<string,mixed> */
    /** Sección `smtp` de config/dga.php: lote, tope de segundos, retroceso, atascados, redirigir_a y remitente (la CONEXIÓN va en config/mail.php). */
    private array $smtpCfg = [];
    private ?string $claveSmtp = null;

    public function __construct(private Db $db, private Config $cfg, ?callable $salida = null)
    {
        $host = (string) preg_replace('/[^A-Za-z0-9.\-]/', '', (string) gethostname());
        $this->instancia = 'cron:' . ($host !== '' ? substr($host, 0, 60) : 'host') . ':' . getmypid() . ':' . bin2hex(random_bytes(3));
        $this->salida = $salida;
    }

    /** Nombre del bloqueo de MySQL (GET_LOCK) que impide dos emisores a la vez sobre la misma base. */
    public static function nombreBloqueo(Db $db): string
    {
        return 'dga_emisor_' . substr(md5((string) $db->valor('SELECT DATABASE()')), 0, 16);
    }

    /**
     * @param array{dry_run?:bool,solo_id?:?string,limite?:?int,sin_bloqueo?:bool,verbose?:bool} $opc
     * @return array<string,mixed> codigo (0 ok, 2 conexión/configuración SMTP), motivo, contadores...
     */
    public function ejecutar(array $opc = []): array
    {
        $dry = (bool) ($opc['dry_run'] ?? false);
        $soloId = isset($opc['solo_id']) && $opc['solo_id'] !== '' ? (string) $opc['solo_id'] : null;
        $verbose = (bool) ($opc['verbose'] ?? false);
        $this->res = ['codigo' => 0, 'motivo' => null, 'reclamados' => 0, 'enviados' => 0, 'errores' => 0, 'reintentos' => 0,
            'liberados' => 0, 'vencidos' => 0, 'agotados' => 0, 'atascados' => 0, 'restante_hoy' => null, 'bloqueado' => false];
        $this->actividad = false;

        // 1) Configuración SMTP (antes de reclamar nada: si falta, no se toca ningún correo)
        try {
            $this->smtpCfg = $this->leerConfigSmtp();
        } catch (ErrorEnvio $e) {
            if (!$dry) {
                $this->res['codigo'] = 2;
                $this->res['motivo'] = 'config_smtp';
                $this->linea('FALLO', 'Configuración SMTP: ' . $e->getMessage());
                return $this->res;
            }
            $this->linea('AVISO', 'Configuración SMTP incompleta (en modo prueba no se necesita): ' . $e->getMessage());
            $this->smtpCfg = [];
        }

        // 2) Bloqueo: dos crons a la vez no deben correr (el reclamo atómico lo haría seguro de todos modos)
        $lock = null;
        if (!$dry && empty($opc['sin_bloqueo'])) {
            $lock = self::nombreBloqueo($this->db);
            if ((int) $this->db->valor('SELECT GET_LOCK(?, 0)', [$lock]) !== 1) {
                $this->res['bloqueado'] = true;
                $this->res['motivo'] = 'bloqueado';
                if ($verbose) {
                    $this->linea('INFO', 'Otra instancia del emisor está en ejecución: esta corrida termina.');
                }
                return $this->res;
            }
        }
        try {
            $this->correr($dry, $soloId, $opc['limite'] ?? null, $verbose);
        } finally {
            if ($lock !== null) {
                try {
                    $this->db->valor('SELECT RELEASE_LOCK(?)', [$lock]);
                } catch (\Throwable) {
                    // la conexión se cierra al terminar el proceso y con ella el bloqueo
                }
            }
        }
        return $this->res;
    }

    // ================================================================================================ corrida

    private function correr(bool $dry, ?string $soloId, mixed $limiteOpc, bool $verbose): void
    {
        $pol = $this->politica();
        $reglas = array_values(array_unique(array_merge($pol['dominios'], $pol['copias'])));
        if ($reglas === []) {
            $this->res['motivo'] = 'sin_dominios';
            $this->linea('AVISO', 'No hay dominios permitidos (cmp_config.correo_dominios_permitidos vacío): no se envía nada.');
            return;
        }
        $ahora = Clock::ahora();
        $loteMax = max(1, min(self::MAX_LOTE, (int) ($this->smtpCfg['lote'] ?? 10)));
        if (is_numeric($limiteOpc) && (int) $limiteOpc > 0) {
            $loteMax = min(self::MAX_LOTE, (int) $limiteOpc);
        }
        $maxSeg = max(5, min(600, (int) ($this->cfg->get('smtp.max_segundos', 50))));
        $deadline = microtime(true) + $maxSeg;

        if ($dry) {
            $this->linea('INFO', 'MODO PRUEBA (--dry-run): no se envía ni se modifica nada.');
            $this->linea('INFO', 'Dominios/direcciones permitidos: ' . implode(', ', $pol['dominios']) . ' | copias de respaldo: ' . (implode(', ', $pol['copias']) ?: '(ninguna)'));
        } else {
            $this->mantenimiento($pol, $ahora, $soloId);
        }

        $smtp = null;   // Transporte (se crea al primer envío)
        $vistos = [];
        try {
            for ($vuelta = 0; $vuelta < self::MAX_LOTES_POR_CORRIDA; $vuelta++) {
                $ahora = Clock::ahora();
                $quedan = $this->cuotaRestante($pol, $ahora);
                $this->res['restante_hoy'] = $quedan;
                if ($quedan <= 0) {
                    $this->res['motivo'] = 'limite_diario';
                    if ($verbose || $dry) {
                        $this->linea('INFO', 'Límite diario alcanzado (' . $pol['limite_diario'] . ' correos): no se envía más hoy.');
                    }
                    break;
                }
                $n = min($loteMax, $quedan, $soloId !== null ? 1 : self::MAX_LOTE);
                $filas = $dry ? $this->candidatos($n, $pol, $ahora, $soloId) : $this->reclamar($n, $pol, $ahora, $soloId);
                if ($filas === []) {
                    break;
                }
                $nuevos = array_diff(array_column($filas, 'id'), $vistos);
                if ($nuevos === []) {
                    break;   // nada nuevo (protección contra bucles)
                }
                $vistos = array_merge($vistos, $nuevos);
                $this->res['reclamados'] += $dry ? 0 : count($filas);
                $this->res['restante_hoy'] = $quedan - ($dry ? 0 : count($filas));

                foreach ($filas as $i => $f) {
                    if ($dry) {
                        $this->mostrarCandidato($f, $pol, $reglas);
                        continue;
                    }
                    if (microtime(true) > $deadline) {
                        $this->liberarResto(array_slice($filas, $i), 'Liberado: sin tiempo en esta ejecución.');
                        break 2;
                    }
                    $r = $this->procesar($f, $pol, $reglas, $smtp);
                    if ($r === 'abortar') {
                        $this->liberarResto(array_slice($filas, $i + 1), 'Liberado: el servidor SMTP no estaba disponible.');
                        break 2;
                    }
                }
                if ($dry || $soloId !== null || microtime(true) > $deadline) {
                    break;
                }
            }
        } finally {
            if ($smtp instanceof Transporte) {
                $smtp->cerrar();
            }
        }
        if ($dry) {
            return;
        }
        $r = $this->res;
        if ($this->actividad || $verbose) {
            $this->linea('RESUMEN', sprintf(
                'reclamados=%d enviados=%d errores=%d reintentos=%d liberados=%d vencidos=%d agotados=%d atascados=%d restante_hoy=%s%s',
                $r['reclamados'], $r['enviados'], $r['errores'], $r['reintentos'], $r['liberados'], $r['vencidos'], $r['agotados'], $r['atascados'],
                $r['restante_hoy'] === null ? '-' : (string) $r['restante_hoy'], $r['motivo'] ? ' motivo=' . $r['motivo'] : ''
            ), true);
        }
    }

    // ================================================================================================ política

    /** @return array<string,mixed> */
    private function politica(): array
    {
        $claves = ['correo_remitente_nombre', 'correo_responder_a', 'correo_dominios_permitidos', 'copias_respaldo',
            'correo_max_antiguedad_horas', 'correo_max_intentos', 'correo_limite_diario'];
        $in = implode(',', array_fill(0, count($claves), '?'));
        $v = [];
        foreach ($this->db->todos("SELECT clave, valor FROM cmp_config WHERE clave IN ($in)", $claves) as $f) {
            $v[(string) $f['clave']] = json_decode((string) $f['valor'], true);
        }
        $texto = static fn (string $k, string $def): string => isset($v[$k]) && is_scalar($v[$k]) ? (string) $v[$k] : $def;
        $num = static fn (string $k, float $def): float => isset($v[$k]) && is_numeric($v[$k]) ? (float) $v[$k] : $def;
        $lista = static function (string $k) use ($v): array {
            $x = $v[$k] ?? [];
            if (!is_array($x)) {
                return [];
            }
            $o = [];
            foreach ($x as $e) {
                if (is_string($e) && trim($e) !== '') {
                    $o[] = strtolower(trim($e));
                }
            }
            return array_values(array_unique($o));
        };
        return [
            'remitente_nombre' => $texto('correo_remitente_nombre', 'Compras'),
            'responder_a' => $texto('correo_responder_a', ''),
            'dominios' => $lista('correo_dominios_permitidos'),
            'copias' => $lista('copias_respaldo'),
            'max_horas' => $num('correo_max_antiguedad_horas', 72),
            'max_intentos' => max(1, (int) $num('correo_max_intentos', 5)),
            'limite_diario' => (int) $num('correo_limite_diario', 400),
        ];
    }

    /**
     * Ajustes del emisor (config/dga.php → `smtp`) y revisión de la configuración del correo de Laravel (config/mail.php).
     * @return array<string,mixed>
     * @throws ErrorEnvio (conexion = true, permanente)
     */
    private function leerConfigSmtp(): array
    {
        $c = $this->cfg->get('smtp');
        if (!is_array($c)) {
            throw new ErrorEnvio('Falta la sección «smtp» en config/dga.php.', 'conexion', null, true, true);
        }
        $mail = Transporte::configuracion();
        $remitente = trim((string) ($c['remitente'] ?? ''));
        if ($remitente === '') {
            $remitente = trim($mail['usuario']);
        }
        if (!Transporte::direccionValida($remitente)) {
            throw new ErrorEnvio('El remitente (MAIL_FROM_ADDRESS) no es una dirección válida.', 'conexion', null, true, true);
        }
        $c['remitente'] = $remitente;
        $this->claveSmtp = $mail['password'];
        return $c;
    }
    // ================================================================================================ mantenimiento

    /** @param array<string,mixed> $pol */
    private function mantenimiento(array $pol, \DateTimeImmutable $ahora, ?string $soloId): void
    {
        $filtro = $soloId !== null ? ' AND id = ?' : '';
        $extra = $soloId !== null ? [$soloId] : [];

        // Vencidos (antigüedad máxima)
        $horas = $pol['max_horas'];
        $corte = Clock::sql($ahora->modify('-' . (int) round($horas * 3600) . ' seconds'));
        $txtHoras = floor($horas) == $horas ? (string) (int) $horas : rtrim(rtrim(number_format($horas, 2, '.', ''), '0'), '.');
        $n = $this->db->afectadas(
            "UPDATE cmp_notificaciones SET estado = 'error', error = ? WHERE estado = 'pendiente' AND created_at < ?" . $filtro,
            array_merge(["Vencido: no se envió dentro de $txtHoras horas.", $corte], $extra)
        );
        $this->res['vencidos'] = $n;
        if ($n > 0) {
            $this->linea('VENCIDOS', "$n correo(s) pendiente(s) con más de $txtHoras horas pasaron a error.", true);
        }

        // Intentos agotados
        $n = $this->db->afectadas(
            "UPDATE cmp_notificaciones SET estado = 'error', error = CONCAT(COALESCE(CONCAT(NULLIF(error, ''), ' · '), ''), 'Máximo de intentos alcanzado.') "
            . "WHERE estado = 'pendiente' AND intentos >= ?" . $filtro,
            array_merge([$pol['max_intentos']], $extra)
        );
        $this->res['agotados'] = $n;
        if ($n > 0) {
            $this->linea('AGOTADOS', "$n correo(s) alcanzaron el máximo de intentos y pasaron a error.", true);
        }

        // Atascados en «enviando»
        $minutos = max(1, (int) $this->cfg->get('smtp.atascados_minutos', 10));
        $limite = Clock::sql($ahora->modify("-{$minutos} minutes"));
        $reintentar = strtolower((string) $this->cfg->get('smtp.atascados_accion', 'error')) === 'reintentar';
        $filas = $this->db->todos(
            "SELECT id, intentos FROM cmp_notificaciones WHERE estado = 'enviando' AND (reclamado_at IS NULL OR reclamado_at < ?)" . $filtro . ' ORDER BY reclamado_at LIMIT 50',
            array_merge([$limite], $extra)
        );
        foreach ($filas as $f) {
            if ($reintentar && (int) $f['intentos'] < $pol['max_intentos']) {
                $ok = $this->db->afectadas(
                    "UPDATE cmp_notificaciones SET estado = 'pendiente', reclamado_at = NULL, error = ? WHERE id = ? AND estado = 'enviando'",
                    ['Liberado: el envío anterior no se completó.', $f['id']]
                );
            } else {
                $ok = $this->db->afectadas(
                    "UPDATE cmp_notificaciones SET estado = 'error', error = ? WHERE id = ? AND estado = 'enviando'",
                    ['Envío sin confirmar: revisa si salió (carpeta Enviados) antes de reintentar.', $f['id']]
                );
            }
            if ($ok > 0) {
                $this->res['atascados']++;
                $this->linea($reintentar ? 'LIBERADO' : 'ATASCADO', $f['id'] . ($reintentar ? ': vuelve a pendiente.' : ': pasa a error (sin confirmar).'), true);
            }
        }
    }

    /** @param array<string,mixed> $pol */
    private function cuotaRestante(array $pol, \DateTimeImmutable $ahora): int
    {
        $ini = $ahora->setTimezone(new \DateTimeZone('America/Mexico_City'))->setTime(0, 0, 0);
        $hoy = (int) $this->db->valor(
            "SELECT COUNT(*) FROM cmp_notificaciones WHERE estado IN ('enviando', 'enviado') AND reclamado_at >= ?",
            [Clock::sql($ini)]
        );
        return max(0, $pol['limite_diario'] - $hoy);
    }

    // ================================================================================================ reclamo

    /**
     * Condición SQL (y parámetros) de elegibilidad de los pendientes: sin agotar intentos y fuera del retroceso.
     * @param array<string,mixed> $pol
     * @return array{0:string,1:list<mixed>}
     */
    private function elegibles(array $pol, \DateTimeImmutable $ahora, ?string $soloId, bool $conAntiguedad): array
    {
        $sql = "estado = 'pendiente' AND intentos < ?";
        $p = [$pol['max_intentos']];
        if ($soloId !== null) {
            return [$sql . ' AND id = ?', array_merge($p, [$soloId])];
        }
        $base = max(1, (int) $this->cfg->get('smtp.backoff_base_seg', 120));
        $sql .= ' AND (reclamado_at IS NULL OR intentos <= 0 OR reclamado_at <= DATE_SUB(CAST(? AS DATETIME(3)), INTERVAL LEAST(3600, ? * POW(2, LEAST(intentos - 1, 12))) SECOND))';
        $p[] = Clock::sql($ahora);
        $p[] = $base;
        if ($conAntiguedad) {
            $sql .= ' AND created_at >= ?';
            $p[] = Clock::sql($ahora->modify('-' . (int) round($pol['max_horas'] * 3600) . ' seconds'));
        }
        return [$sql, $p];
    }

    /**
     * Vista previa (sin reclamar) de los siguientes correos.
     * @param array<string,mixed> $pol
     * @return list<array<string,mixed>>
     */
    private function candidatos(int $n, array $pol, \DateTimeImmutable $ahora, ?string $soloId): array
    {
        [$sql, $p] = $this->elegibles($pol, $ahora, $soloId, true);
        return $this->db->todos(
            'SELECT id, para_correo, para_nombre, asunto, cuerpo_html, tipo, requisicion_id, intentos, created_at FROM cmp_notificaciones WHERE ' . $sql
            . ' ORDER BY created_at, id LIMIT ' . (int) $n,
            $p
        );
    }

    /**
     * Reclama hasta $n correos de forma atómica y devuelve SOLO los que ganó este proceso.
     * @param array<string,mixed> $pol
     * @return list<array<string,mixed>>
     */
    private function reclamar(int $n, array $pol, \DateTimeImmutable $ahora, ?string $soloId): array
    {
        [$sql, $p] = $this->elegibles($pol, $ahora, $soloId, false);
        // Si otro emisor se lleva TODOS los candidatos entre nuestro SELECT y nuestro UPDATE, se vuelve a elegir (hay más trabajo).
        for ($intento = 0; $intento < 6; $intento++) {
            $ids = array_map('strval', array_column(
                $this->db->todos('SELECT id FROM cmp_notificaciones WHERE ' . $sql . ' ORDER BY created_at, id LIMIT ' . (int) $n, $p),
                'id'
            ));
            if ($ids === []) {
                return [];
            }
            $etiqueta = $this->instancia . '#' . (++$this->numLote);
            $in = implode(',', array_fill(0, count($ids), '?'));
            $ganadas = $this->db->afectadas(
                "UPDATE cmp_notificaciones SET estado = 'enviando', reclamado_at = ?, intentos = intentos + 1, emisor = ?, error = NULL "
                . "WHERE id IN ($in) AND estado = 'pendiente'",
                array_merge([Clock::sql($ahora), $etiqueta], $ids)
            );
            if ($ganadas === 0) {
                continue;
            }
            return $this->db->todos(
                'SELECT id, para_correo, para_nombre, asunto, cuerpo_html, tipo, requisicion_id, intentos, created_at FROM cmp_notificaciones '
                . "WHERE id IN ($in) AND estado = 'enviando' AND emisor = ? ORDER BY created_at, id",
                array_merge($ids, [$etiqueta])
            );
        }
        return [];
    }

    // ================================================================================================ envío de un correo

    /**
     * @param array<string,mixed> $f
     * @param array<string,mixed> $pol
     * @param list<string> $reglas
     */
    private function procesar(array $f, array $pol, array $reglas, ?Transporte &$smtp): string
    {
        $id = (string) $f['id'];
        $destino = trim((string) $f['para_correo']);
        $tag = $this->etiqueta($f);

        $motivo = $this->evaluar($f, $destino, $pol, $reglas);
        if ($motivo !== null) {
            $this->marcarError($id, $motivo);
            $this->res['errores']++;
            $this->linea('ERROR', "$tag: $motivo", true);
            return 'error';
        }

        $redirigir = trim((string) ($this->smtpCfg['redirigir_a'] ?? ''));
        $asunto = self::lineaSegura((string) $f['asunto'], 180);
        $nombre = self::nombreSeguro((string) ($this->smtpCfg['remitente_nombre'] ?? ''));
        $nombrePol = self::nombreSeguro($pol['remitente_nombre']);
        $responder = Transporte::direccionValida(trim($pol['responder_a'])) ? trim($pol['responder_a']) : '';
        $m = [
            'de' => (string) $this->smtpCfg['remitente'],
            'deNombre' => $nombrePol !== '' ? $nombrePol : ($nombre !== '' ? $nombre : 'Compras'),
            'para' => $redirigir !== '' ? $redirigir : $destino,
            'paraNombre' => $redirigir !== '' ? '' : self::nombreSeguro((string) ($f['para_nombre'] ?? '')),
            'asunto' => $redirigir !== '' ? '[PRUEBA → ' . self::enmascarar($destino) . '] ' . $asunto : $asunto,
            'html' => mb_scrub((string) $f['cuerpo_html']),
            'responderA' => $responder,
            'id' => $id,
        ];

        try {
            $smtp ??= new Transporte();
            $smtp->enviar($m);
        } catch (ErrorEnvio $e) {
            $texto = $this->limpiar($e->getMessage());
            if ($e->conexion) {
                // No es culpa del correo: se libera sin gastar el intento y se suspende la corrida.
                $this->liberar($id, 'Fallo de conexión/configuración SMTP: ' . $texto);
                $this->res['codigo'] = 2;
                $this->res['motivo'] = 'smtp_no_disponible';
                $this->linea('FALLO', "SMTP no disponible ({$e->fase}): $texto", true);
                return 'abortar';
            }
            if ($e->permanente) {
                $this->marcarError($id, "El servidor rechazó el correo: $texto");
                $this->res['errores']++;
                $this->linea('ERROR', "$tag: $texto", true);
                return 'error';
            }
            return $this->reintentar($f, $pol, "Fallo al enviar: $texto", $tag);
        } catch (\Throwable $e) {
            return $this->reintentar($f, $pol, 'Fallo inesperado al enviar: ' . $this->limpiar($e->getMessage()), $tag);
        }

        $this->res['enviados']++;
        $this->linea('ENVIADO', $tag . ($redirigir !== '' ? ' (REDIRIGIDO A PRUEBA)' : ''), true);
        try {
            $this->db->afectadas(
                "UPDATE cmp_notificaciones SET estado = 'enviado', enviado_at = ?, error = ? WHERE id = ? AND estado = 'enviando'",
                [Clock::sql(), $redirigir !== '' ? '[PRUEBA] enviado a la dirección de prueba, no al destinatario real.' : null, $id]
            );
        } catch (\Throwable $e) {
            $this->linea('AVISO', "$id: se envió pero no se pudo marcar como enviado (" . $this->limpiar($e->getMessage()) . ').', true);
        }
        return 'enviado';
    }

    /**
     * Validaciones previas al envío (las mismas en --dry-run). null = se puede enviar.
     * @param array<string,mixed> $f
     * @param array<string,mixed> $pol
     * @param list<string> $reglas
     */
    private function evaluar(array $f, string $destino, array $pol, array $reglas): ?string
    {
        if (!Transporte::direccionValida($destino)) {
            return 'Destinatario con formato no válido.';
        }
        if (!self::permitido($destino, $reglas)) {
            return 'Destinatario fuera de la lista de dominios permitidos.';
        }
        $liga = self::llevaLigaAprobacion((string) $f['tipo'], (string) $f['cuerpo_html']);
        if ($liga && self::esCopia($f)) {
            return 'Bloqueado: una copia de respaldo no puede llevar ligas de aprobación.';
        }
        // Defensa en profundidad: una dirección permitida SOLO por ser de respaldo nunca recibe ligas de aprobación.
        if ($liga && self::permitido($destino, $pol['copias']) && !self::permitido($destino, $pol['dominios'])) {
            return 'Bloqueado: una dirección de respaldo no puede recibir ligas de aprobación.';
        }
        if (self::lineaSegura((string) $f['asunto'], 180) === '' || trim((string) $f['cuerpo_html']) === '') {
            return 'Correo sin asunto o sin cuerpo.';
        }
        return null;
    }

    /**
     * @param array<string,mixed> $f
     * @param array<string,mixed> $pol
     * @param list<string> $reglas
     */
    private function mostrarCandidato(array $f, array $pol, array $reglas): void
    {
        $this->actividad = true;
        $destino = trim((string) $f['para_correo']);
        $motivo = $this->evaluar($f, $destino, $pol, $reglas);
        $tag = $this->etiqueta($f);
        $asunto = mb_substr(self::lineaSegura((string) $f['asunto'], 180), 0, 70);
        $redirigir = trim((string) ($this->smtpCfg['redirigir_a'] ?? ''));
        if ($motivo !== null) {
            $this->linea('BLOQUEARÍA', "$tag: $motivo");
        } else {
            $this->linea('ENVIARÍA', "$tag intento " . ((int) $f['intentos'] + 1) . ($redirigir !== '' ? ' (a la dirección de prueba)' : '') . " «{$asunto}»");
        }
    }

    // ================================================================================================ marcas de estado

    private function marcarError(string $id, string $motivo): void
    {
        $this->db->afectadas(
            "UPDATE cmp_notificaciones SET estado = 'error', error = ? WHERE id = ? AND estado = 'enviando'",
            [$this->limpiar($motivo), $id]
        );
    }

    /** Devuelve el correo a `pendiente` SIN gastar el intento (nunca se intentó). */
    private function liberar(string $id, string $motivo): void
    {
        $this->db->afectadas(
            "UPDATE cmp_notificaciones SET estado = 'pendiente', reclamado_at = NULL, intentos = GREATEST(intentos - 1, 0), error = ? WHERE id = ? AND estado = 'enviando'",
            [$this->limpiar($motivo), $id]
        );
        $this->res['liberados']++;
    }

    /** @param list<array<string,mixed>> $filas */
    private function liberarResto(array $filas, string $motivo): void
    {
        foreach ($filas as $f) {
            $this->liberar((string) $f['id'], $motivo);
        }
        if ($filas !== []) {
            $this->linea('LIBERADOS', count($filas) . ' correo(s) del lote vuelven a pendiente sin gastar intento.', true);
        }
    }

    /**
     * Fallo temporal: vuelve a `pendiente` (conserva reclamado_at como referencia del retroceso) o pasa a `error` si ya
     * no quedan intentos.
     * @param array<string,mixed> $f
     * @param array<string,mixed> $pol
     */
    private function reintentar(array $f, array $pol, string $motivo, string $tag): string
    {
        $id = (string) $f['id'];
        $motivo = $this->limpiar($motivo);
        if ((int) $f['intentos'] >= $pol['max_intentos']) {
            $this->db->afectadas(
                "UPDATE cmp_notificaciones SET estado = 'error', error = ? WHERE id = ? AND estado = 'enviando'",
                [$this->limpiar($motivo . ' · Máximo de intentos alcanzado.'), $id]
            );
            $this->res['errores']++;
            $this->linea('ERROR', "$tag: $motivo (máximo de intentos)", true);
            return 'error';
        }
        $this->db->afectadas("UPDATE cmp_notificaciones SET estado = 'pendiente', error = ? WHERE id = ? AND estado = 'enviando'", [$motivo, $id]);
        $this->res['reintentos']++;
        $this->linea('REINTENTO', "$tag: $motivo", true);
        return 'reintento';
    }

    // ================================================================================================ utilidades

    /** Regla con «@» en medio = dirección exacta; «dominio.mx» o «@dominio.mx» = todo ese dominio (no subdominios). */
    public static function permitido(string $correo, array $reglas): bool
    {
        $c = strtolower(trim($correo));
        $dominio = substr($c, (int) strrpos($c, '@') + 1);
        foreach ($reglas as $r) {
            $r = strtolower(trim((string) $r));
            if ($r === '') {
                continue;
            }
            if (strpos($r, '@') > 0 ? $r === $c : ltrim($r, '@') === $dominio) {
                return true;
            }
        }
        return false;
    }

    /** @param array<string,mixed> $f */
    public static function esCopia(array $f): bool
    {
        return (string) ($f['para_nombre'] ?? '') === 'Copia de respaldo' || str_starts_with((string) $f['asunto'], '[Copia] ');
    }

    public static function llevaLigaAprobacion(string $tipo, string $html): bool
    {
        return str_starts_with(strtolower($tipo), 'autorizacion')
            || stripos($html, '/compras/aprobar/') !== false
            || preg_match('#/aprobar/[A-Za-z0-9_-]{24,}#', $html) === 1;
    }

    public static function lineaSegura(string $t, int $max = 200): string
    {
        $t = (string) preg_replace('/[\x00-\x1f\x7f\x{0085}\x{2028}\x{2029}]+/u', ' ', mb_scrub($t));
        $t = trim((string) preg_replace('/\s{2,}/u', ' ', $t));
        return mb_substr($t, 0, $max);
    }

    public static function nombreSeguro(string $t): string
    {
        return trim(str_replace(['<', '>', '"'], '', self::lineaSegura($t, 80)));
    }

    public static function enmascarar(string $c): string
    {
        $i = strpos($c, '@');
        return $i === false || $i < 1 ? '***' : $c[0] . '***' . substr($c, $i);
    }

    /** @param array<string,mixed> $f */
    private function etiqueta(array $f): string
    {
        return $f['id'] . ' [' . self::lineaSegura((string) $f['tipo'], 40) . '] -> ' . self::enmascarar((string) $f['para_correo']);
    }

    /** Quita la contraseña SMTP y tokens largos de un texto antes de guardarlo o mostrarlo; máx. 300 caracteres. */
    private function limpiar(string $t): string
    {
        $t = self::lineaSegura($t, 1000);
        if ($this->claveSmtp !== null && strlen($this->claveSmtp) >= 4) {
            $t = str_replace($this->claveSmtp, '***', $t);
        }
        $t = (string) preg_replace('/[A-Za-z0-9_\-.]{40,}/', '***', $t);
        return mb_strlen($t) > 300 ? mb_substr($t, 0, 300) : $t;
    }

    /** Línea de bitácora: pantalla (cron) y archivo de registro. `$actividad` marca que la corrida hizo algo (imprime resumen). */
    private function linea(string $nivel, string $texto, bool $actividad = false): void
    {
        if ($actividad) {
            $this->actividad = true;
        }
        $texto = $this->limpiar($texto);
        $linea = Clock::ahora()->format('Y-m-d\TH:i:s\Z') . ' ' . str_pad($nivel, 9) . ' ' . $texto;
        if ($this->salida !== null) {
            ($this->salida)($linea);
        }
        if (in_array($nivel, ['ERROR', 'FALLO', 'AVISO', 'REINTENTO', 'ENVIADO', 'ATASCADO', 'VENCIDOS', 'AGOTADOS'], true)) {
            Log::escribir(in_array($nivel, ['ERROR', 'FALLO'], true) ? 'error' : 'info', 'emisor-correos ' . $nivel . ' ' . $texto);
        }
    }
}
