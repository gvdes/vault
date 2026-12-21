<?php
declare(strict_types=1);

namespace Dga\Domain\Compras\Correo;

use Dga\Db;
use Dga\Domain\Compras\Montos;
use Dga\Domain\Compras\Reglas;

/**
 * Cara de datos de los correos de Compras: arma el HTML (equivale a cmp_esc, cmp_html, cmp_estado_label, cmp_nivel_label,
 * cmp_partidas_html, cmp_cadena_aprobacion_html, cmp_comparativo_html y cmp_resumen_aprobacion_html de Postgres). El ENVÍO
 * (SMTP) no es de esta clase: los correos se encolan con Outbox::encolar() y los manda el emisor.
 * El HTML es byte a byte el que producía la base (mismos estilos y textos).
 */
final class Plantillas
{
    /** cmp_esc: escapa & < > " (en ese orden); null = ''. */
    public static function esc(?string $p): string
    {
        return str_replace(['&', '<', '>', '"'], ['&amp;', '&lt;', '&gt;', '&quot;'], $p ?? '');
    }

    /** cmp_estado_label. */
    public static function estadoLabel(?string $estado): ?string
    {
        return match ($estado) {
            'recibida' => '1. Recibida / Por validar',
            'en_cotizacion' => 'En cotización',
            'en_autorizacion' => '2. En firma / autorización',
            'autorizada' => 'Autorizada (por fondear)',
            'fondeada' => 'Fondeada (dinero entregado)',
            'comprada' => 'Comprada',
            'entregada' => 'Comprada y entregada',
            'en_espera' => 'En espera',
            'rechazada' => 'Rechazada',
            'cancelada' => 'Cancelada',
            default => $estado,
        };
    }

    /** cmp_nivel_label. */
    public static function nivelLabel(?string $nivel): ?string
    {
        return match ($nivel) {
            'finanzas' => 'Finanzas',
            'direccion' => 'Dirección',
            'ceo' => 'los CEOs',
            default => $nivel,
        };
    }

    /** Número sin ceros a la derecha (equivale a trim_scale(x)::text). */
    public static function num(float|int|string|null $x): string
    {
        $s = number_format((float) ($x ?? 0), 4, '.', '');
        $s = rtrim(rtrim($s, '0'), '.');
        return $s === '' || $s === '-0' ? '0' : $s;
    }

    /** cmp_html: plantilla HTML sobria (misma apariencia que src/lib/compras/outbox.js). */
    public static function html(string $titulo, ?string $cuerpo, ?string $boton = null, ?string $url = null, ?string $boton2 = null, ?string $url2 = null, string $marca = 'GRUPO VIZCARRA · COMPRAS INDIRECTAS'): string
    {
        $btn = '';
        if ($boton !== null && $url !== null) {
            $btn = '<p style="margin:20px 0 4px"><a href="' . self::esc($url) . '" style="background:#1f5fae;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:700;display:inline-block">'
                . self::esc($boton) . '</a>'
                . ($boton2 !== null && $url2 !== null
                    ? ' <a href="' . self::esc($url2) . '" style="background:#ffffff;color:#b42318;text-decoration:none;padding:9px 17px;border:1px solid #b42318;border-radius:8px;font-weight:700;display:inline-block">'
                        . self::esc($boton2) . '</a>'
                    : '')
                . '</p>';
        }
        return '<div style="font-family:Segoe UI,Arial,sans-serif;background:#f4f6fa;padding:24px">'
            . '<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #dfe5ee;border-radius:10px;overflow:hidden">'
            . '<tr><td style="background:#1f5fae;color:#ffffff;padding:14px 20px;font-size:13px;font-weight:700;letter-spacing:.04em">' . self::esc($marca) . '</td></tr>'
            . '<tr><td style="padding:22px 20px;color:#1f2937;font-size:14px;line-height:1.55">'
            . '<h2 style="margin:0 0 12px;font-size:17px;color:#111827">' . self::esc($titulo) . '</h2>'
            . ($cuerpo ?? '')
            . $btn
            . '</td></tr><tr><td style="padding:12px 20px;font-size:11px;color:#6b7280;background:#f9fafb">Mensaje automático de la plataforma de inventarios. No respondas a este correo.</td></tr></table></div>';
    }

    /** cmp_partidas_html: lista «cantidad × producto» de las partidas del folio. */
    public static function partidasHtml(Db $db, string $folio): string
    {
        $li = '';
        foreach ($db->todos('SELECT cantidad, producto FROM cmp_partidas WHERE folio = ? ORDER BY num', [$folio]) as $p) {
            $li .= '<li>' . self::num($p['cantidad']) . ' × ' . self::esc((string) $p['producto']) . '</li>';
        }
        return '<ul style="margin:8px 0;padding-left:18px">' . $li . '</ul>';
    }

    /** cmp_cadena_aprobacion_html: aprobaciones de la ronda vigente («Ya aprobaron: …»); '' si no hay. */
    public static function cadenaAprobacionHtml(Db $db, string $folio): string
    {
        $desde = Reglas::desdeAutorizacion($db, $folio);
        $partes = [];
        foreach ($db->todos("SELECT nivel, aprobador_nombre FROM cmp_aprobaciones WHERE folio = ? AND decision = 'aprobada' AND fecha >= ? ORDER BY fecha, id", [$folio, $desde]) as $a) {
            $partes[] = self::nivelLabel((string) $a['nivel']) . ' (' . self::esc((string) $a['aprobador_nombre']) . ')';
        }
        return $partes === [] ? '' : '<p style="margin:8px 0;color:#374151"><b>Ya aprobaron:</b> ' . implode(' → ', $partes) . '</p>';
    }

    /** cmp_comparativo_html: un bloque por cotización activa (total, entrega, garantía, crédito, anticipo, distribuidor). */
    public static function comparativoHtml(Db $db, string $folio): string
    {
        $r = '';
        foreach ($db->todos('SELECT * FROM cmp_cotizaciones WHERE folio = ? AND activo = 1 ORDER BY created_at, id', [$folio]) as $c) {
            $elegida = (int) $c['elegida'] === 1;
            $garantia = $c['garantia_responsable'] === 'ninguna' ? 'Sin garantía' : ($c['garantia_meses'] === null ? '—' : $c['garantia_meses'] . ' m');
            $credito = $c['dias_credito'] === null ? '—' : ((int) $c['dias_credito'] === 0 ? 'Contado' : $c['dias_credito'] . ' d');
            $anticipo = $c['anticipo_pct'] === null ? '—' : self::num($c['anticipo_pct']) . '%';
            $dist = $c['distribuidor_autorizado'] === null ? '—' : ((int) $c['distribuidor_autorizado'] === 1 ? 'Sí' : 'No');
            $r .= '<table role="presentation" width="100%" style="border-collapse:collapse;margin:6px 0;border:1px solid #dfe5ee' . ($elegida ? ';background:#e3f5e9' : '') . '">'
                . '<tr><td style="padding:6px 8px;vertical-align:top"><b>' . self::esc((string) $c['proveedor']) . '</b>'
                . ($elegida ? '<br><span style="font-size:11px;color:#4b5563">✔ Elegida</span>' : '') . '</td>'
                . '<td align="right" style="padding:6px 8px;vertical-align:top;white-space:nowrap"><b>$' . Montos::moneda(Montos::cotizacion($db, (string) $c['id'])) . '</b>'
                . ((int) $c['iva_incluido'] === 1 ? '' : '<br><span style="font-size:11px;color:#4b5563">IVA sumado al total</span>') . '</td></tr>'
                . '<tr><td colspan="2" style="padding:0 8px 6px;font-size:12px;color:#374151">'
                . 'Entrega: ' . ($c['tiempo_entrega_dias'] === null ? '—' : $c['tiempo_entrega_dias'] . ' d')
                . ' · Garantía: ' . $garantia
                . ' · Crédito: ' . $credito
                . ' · Anticipo: ' . $anticipo
                . ' · Distribuidor autorizado: ' . $dist
                . '</td></tr></table>';
        }
        return $r;
    }

    /** cmp_resumen_aprobacion_html: resumen de la requisición (folio, solicitante, urgencia, proveedor, monto) + partidas + comparativo. */
    public static function resumenAprobacionHtml(Db $db, string $folio): string
    {
        $r = $db->uno('SELECT folio, solicitante_nombre, area, urgencia, proveedor_elegido FROM cmp_requisiciones WHERE folio = ?', [$folio]);
        if ($r === null) {
            return '';   // select ... from requisiciones where folio = ... sin filas -> NULL
        }
        return '<table role="presentation" style="border-collapse:collapse;font-size:13px;margin:6px 0">'
            . '<tr><td style="padding:2px 12px 2px 0;color:#6b7280">Folio</td><td><b>' . self::esc((string) $r['folio']) . '</b></td></tr>'
            . '<tr><td style="padding:2px 12px 2px 0;color:#6b7280">Solicitante</td><td>' . self::esc((string) $r['solicitante_nombre']) . ' · ' . self::esc($r['area'] !== null ? (string) $r['area'] : null) . '</td></tr>'
            . '<tr><td style="padding:2px 12px 2px 0;color:#6b7280">Urgencia</td><td>' . ($r['urgencia'] === 'urgente' ? 'URGENTE' : 'Normal') . '</td></tr>'
            . '<tr><td style="padding:2px 12px 2px 0;color:#6b7280">Proveedor elegido</td><td>' . self::esc($r['proveedor_elegido'] !== null ? (string) $r['proveedor_elegido'] : 'Sin definir') . '</td></tr>'
            . '<tr><td style="padding:2px 12px 2px 0;color:#6b7280">Monto a autorizar</td><td><b>$' . Montos::moneda(Montos::elegido($db, $folio)) . ' MXN</b></td></tr>'
            . '</table>' . self::partidasHtml($db, $folio) . self::leyendaCompraMenorHtml($db, $folio) . self::leyendaExcepcionHtml($db, $folio) . self::comparativoHtml($db, $folio);
    }

    /**
     * Leyenda de la excepción de cotizaciones documentada por Adquisiciones: «Excepción de cotizaciones: Producto o servicio especializado — …»
     * o «… Adjudicación directa instruida por CEO/DGA — …». '' si la requisición no tiene excepción.
     */
    public static function leyendaExcepcionHtml(Db $db, string $folio): string
    {
        $r = $db->uno('SELECT excepcion_tipo, excepcion_instruida_por, excepcion_cotizaciones FROM cmp_requisiciones WHERE folio = ?', [$folio]);
        if ($r === null || $r['excepcion_tipo'] === null) {
            return '';
        }
        $tipo = (string) $r['excepcion_tipo'];
        $texto = $tipo === 'adjudicacion_directa'
            ? 'Adjudicación directa instruida por ' . (Reglas::INSTRUYEN[(string) $r['excepcion_instruida_por']] ?? (string) $r['excepcion_instruida_por'])
            : (Reglas::EXCEPCIONES[$tipo] ?? $tipo);
        return '<p style="margin:8px 0;padding:6px 10px;background:#eef4ff;border:1px solid #b6cdf5;border-radius:6px;font-size:13px;color:#1b3a73"><b>Excepción de cotizaciones: '
            . self::esc($texto) . '</b> — ' . self::esc((string) $r['excepcion_cotizaciones']) . '</p>';
    }
    /**
     * Leyenda para Finanzas cuando la cotización elegida es un REGISTRO de compra menor (es_registro = 1, sin cotización):
     * «Compra menor (menos de $100): sin cotización, solo registro». El umbral es el real de cmp_config.umbral_sin_cotizacion. '' si no aplica.
     */
    public static function leyendaCompraMenorHtml(Db $db, string $folio): string
    {
        if ($db->valor('SELECT 1 FROM cmp_cotizaciones WHERE folio = ? AND es_registro = 1 AND elegida = 1 AND activo = 1 LIMIT 1', [$folio]) === null) {
            return '';
        }
        return '<p style="margin:8px 0;padding:6px 10px;background:#fff7e6;border:1px solid #f0c36d;border-radius:6px;font-size:13px;color:#5f4300"><b>Compra menor (menos de '
            . self::esc(Reglas::umbralSinCotizacionTexto($db)) . '): sin cotización, solo registro</b></p>';
    }

    /**
     * Cuerpo del aviso informativo de baja de personal con equipos no devueltos (inventario; tipo de correo `aviso_baja_equipos_no_devueltos`).
     * Sin ligas ni botones y sin datos bancarios: nombre y puesto de la persona, equipos (con serie), valor calculado, total y quién lo registró.
     * @param list<array{equipo:string,serie:string,valor:string}> $equipos valor ya formateado («1,234.50»)
     */
    public static function avisoBajaEquiposHtml(string $destinatario, string $persona, string $puesto, array $equipos, string $total, string $registro): string
    {
        $filas = '';
        foreach ($equipos as $e) {
            $filas .= '<tr><td style="padding:4px 10px 4px 0;border-bottom:1px solid #eef0f4">' . self::esc($e['equipo']) . '</td>'
                . '<td style="padding:4px 10px 4px 0;border-bottom:1px solid #eef0f4">' . self::esc($e['serie']) . '</td>'
                . '<td align="right" style="padding:4px 0;border-bottom:1px solid #eef0f4;white-space:nowrap">$' . self::esc($e['valor']) . '</td></tr>';
        }
        return self::html(
            'Baja de personal con equipo(s) no devuelto(s)',
            '<p>Hola ' . self::esc($destinatario) . ',</p>'
            . '<p><b>Para tu conocimiento:</b> se registró que <b>' . self::esc($persona) . '</b>' . ($puesto !== '' ? ' (' . self::esc($puesto) . ')' : '')
            . ' no devolvió el/los equipo(s) siguiente(s) al causar baja. El sistema calculó el valor para el descuento o cobro correspondiente.</p>'
            . '<table role="presentation" width="100%" style="border-collapse:collapse;font-size:13px;margin:8px 0">'
            . '<tr style="color:#6b7280;text-align:left"><th style="padding:4px 10px 4px 0">Equipo</th><th style="padding:4px 10px 4px 0">Serie</th><th align="right" style="padding:4px 0">Valor calculado</th></tr>'
            . $filas
            . '<tr><td colspan="2" style="padding:6px 10px 0 0"><b>Total calculado</b></td><td align="right" style="padding:6px 0 0"><b>$' . self::esc($total) . ' MXN</b></td></tr></table>'
            . '<p style="margin:8px 0;color:#374151">Registrado por: <b>' . self::esc($registro) . '</b>.</p>'
            . '<p style="margin:8px 0;font-size:12px;color:#6b7280">El descuento o cobro debe validarlo Recursos Humanos/Legal conforme a la ley aplicable y al convenio firmado por el trabajador. Consulta el detalle en la plataforma (Bajas con adeudo).</p>',
            null,
            null,
            null,
            null,
            'GRUPO VIZCARRA · INVENTARIOS'
        );
    }
}
