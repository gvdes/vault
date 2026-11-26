# SEGURIDAD — backend Laravel 13

Modelo de amenazas, controles vigentes y límites conocidos de la API. Cada control de la sección 3 se verificó leyendo el código
de `backend-laravel/`; la columna «Prueba» indica el archivo de `tests/` que lo cubre (pruebas automáticas contra un MySQL de pruebas).
Última corrida completa de la suite (equipo de desarrollo, PHP 8.3 y MySQL 8.0): **4,514 aprobadas, 0 fallos y 0 omitidas, en 27 archivos** (incluye `t29-compras-proveedores.mjs`, el catálogo de proveedores y el ruteo de pagos, con 244; `t33-compras-compra-menor.mjs`, la compra menor, con 111; y `t34-compras-tres-cotizaciones.mjs`, las tres cotizaciones por monto con su excepción y el aviso a Dirección, con 148).
Es una cifra de **esa** máquina: debe repetirse en su entorno (`node tests/run-all.mjs`, ver `GUIA_PARA_DESARROLLO.md`). Lo que **no** está verificado está en la sección 6.

## 1. Qué se protege y de quién

| Activo | Amenaza principal | Control principal |
|---|---|---|
| Registros de inventario y compras (que nada desaparezca ni se altere) | Un usuario interno (o una cuenta robada) que borra o reescribe evidencia | API sin DELETE (405 + bitácora + alerta a Dirección), guards, tablas de solo inserción, triggers opcionales |
| Decisiones de autorización de compras | Aprobar sin facultad, saltarse el tope, reutilizar una liga | Un solo nivel (Finanzas) con tope por aprobador, ligas de un solo uso, aprobación revalidada contra el tope vigente, `admin` no aprueba |
| A quién se le paga y con qué cuenta (catálogo de proveedores: RFC, CLABE) | Que quien compra cambie la cuenta de un proveedor, pague por otro canal o duplique proveedores | Separación de funciones (Adquisiciones no cambia razón social, RFC, CLABE ni baja), RFC único, validación de CLABE, proveedor y forma de pago congelados desde la autorización, ruteo por canal en `cmp_dinero`, bitácora con antes/después |
| Cuentas y sesiones | Fuerza bruta, robo de token, privilegios escalados | bcrypt, bloqueo por usuario+IP, JWT con revocación, rol leído de la base en cada petición, cuentas solo por consola |
| Endpoints públicos (formulario de compras, ligas de aprobación, QR, conteo de auditorías) | Inundación, correo masivo, enumeración | Límite de tasa por IP, RPC públicas acotadas, tokens de 64 hex, respuestas sin costos ni correos |
| Archivos subidos | Subir código ejecutable, sobrescribir evidencia | Lista blanca de extensión + MIME real, creación exclusiva, fuera de la raíz web, sin ejecución |
| Secretos (`.env`, `DGA_JWT_SECRET`, contraseña de BD, SMTP) | Descarga por URL, fuga en logs o en un repositorio | Aplicación fuera de `public_html`, `.htaccess` que niega todo, log saneado, `.env` en `.gitignore` |

Fuera de alcance: DDoS volumétrico (use un WAF/CDN), 2FA, recuperación de contraseña por correo (no existen), y el endurecimiento del navegador del usuario.

## 2. Cómo desplegar de forma segura (resumen)

1. Aplicación Laravel **fuera** de `public_html`; en `public_html/api/` solo `index.php`, `.htaccess`, `.user.ini` y `root.local.php` (ver `DEPLOY_HOSTINGER.md`).
2. `.env` con `APP_ENV=production`, `APP_DEBUG=false`, `DGA_ENTORNO=produccion`, `DGA_JWT_SECRET` aleatorio de 64+ caracteres (`php -r "echo bin2hex(random_bytes(48));"`),
   `DGA_CORS_ORIGENES` solo con el dominio del front (o vacío si comparten dominio) y **nunca** `*`.
3. `DGA_CONFIAR_PROXY=false` salvo detrás de un proxy/CDN que **añada** la IP real al final de `X-Forwarded-For` (si hay uno y queda en `false`, el límite de tasa vería a todos como una sola IP).
4. Ganchos de prueba apagados: `DGA_TEST_PERMITIR_RELOJ=false`, `DGA_RPC_EJEMPLOS=false`, `DGA_BOOTSTRAP_EXTRA` vacío (`php artisan dga:diagnostico` los marca como `[FALLO]` si están activos).
5. HTTPS obligatorio (la contraseña y el token viajan en claro por HTTP). Comprobar `curl -I http://DOMINIO/api/salud` → 301.
6. Usuario de BD de la web **sin DROP ni DELETE** (cubre `TRUNCATE`; ver §5) y otro con permisos de esquema para `migrate`/`dga:triggers`.
7. Cuentas con `dga:usuario crear … --generar` (o `--password-env`/`--password-stdin`); nunca contraseña por argumento.

## 3. Controles vigentes (verificados en el código)

| Tema | Qué hay | Dónde | Prueba |
|---|---|---|---|
| Cabeceras | Toda respuesta (200, 4xx, 413, 429, 500, preflight) lleva `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, CSP `default-src 'none'; frame-ancestors 'none'`, `Cross-Origin-Resource-Policy: cross-origin`, `Cache-Control: no-store`; sin `X-Powered-By`. `Strict-Transport-Security` (1 año) **solo** si la petición llegó por HTTPS (directo, o `X-Forwarded-Proto` con `DGA_CONFIAR_PROXY=true`). Los archivos llevan nosniff + CSP `sandbox` | `Http/Middleware/CabecerasSeguridad.php`, `public/.htaccess` | t32 |
| CORS | Lista **exacta** de orígenes como patrones anclados (`localhost:9000.evil.com`, `HTTP://…`, barra final y `null` no pasan). **Vacío = ningún origen**. Nunca `Access-Control-Allow-Credentials` (el token va en `Authorization`: no hay CSRF por cookies). Métodos GET/POST/PATCH/OPTIONS | `config/cors.php`, `DgaServiceProvider::derivarConfiguracion` | t32, t02 |
| Errores | En producción un 500 es `{message:"Error interno del servidor.", details:null}`: sin trazas, rutas, SQL ni nombres de tablas; el detalle va solo al log. Los errores de MySQL se traducen a mensajes propios. `display_errors` apagado en `public/index.php` y `public/.user.ini`. `zend.exception_ignore_args=1` (las trazas no llevan argumentos) | `App\Exceptions\ErroresApi`, `Dga\Db::traducir` | t32 |
| Log | `storage/logs/app-AAAA-MM-DD.log` (canal `dga`, 90 días): sin contraseñas, JWT, cabeceras `Authorization`, tokens de liga ni hashes. La IP se registra solo en el aviso de login bloqueado. El límite de tasa guarda sha256, no la IP | `Dga\Log`, `config/logging.php` | t32, t08 |
| Autenticación | JWT HS256 (solo `alg=HS256`; `none` rechazado), firma en tiempo constante, 8 h, revocación por `jti`, **rol y `activo` releídos de la base en cada petición**, invalidación al cambiar contraseña/rol/desactivar (`token_valido_desde`), bcrypt (costo `DGA_BCRYPT_COST`=12), mensajes genéricos, `password_verify` siempre. Un secreto corto o con el texto `CAMBIAR…` **falla cerrado** (500) | `Dga\Auth\Auth`, `Dga\Auth\Jwt` | t02, t32 |
| Fuerza bruta | 5 fallos / 15 min por usuario+IP y 30 por IP → 429 con `Retry-After` | `Auth::login` | t02 |
| Renovación | `/auth/refresh` con tope absoluto de 7 días y gracia de 60 s para el token anterior | `Auth::refrescar` | t02 |
| Anti abuso | Límite de tasa por IP en RPC públicas y lecturas anónimas (429 + `Retry-After`), tope global para `cmp_crear_requisicion`, IPv6 por /64, la IP no se falsea con `X-Forwarded-For` (se usa la **última** dirección) | `Dga\Http\RateLimit`, `Dga\Http\Entrada` | t08, t32 |
| Ganchos de prueba | `X-DGA-Now` (reloj), RPC `ejemplo_*` y `DGA_BOOTSTRAP_EXTRA` están **apagados por omisión** | `PrepararPeticion`, `DgaServiceProvider` | t32 |
| Subidas | Lista blanca (jpg, png, webp, gif, heic/heif, pdf) **y** MIME real por contenido (`finfo`); sin SVG/HTML/PHP; ruta sin `..`; creación exclusiva (nunca sobrescribe ni borra); carpeta fuera de la raíz web con su propio `.htaccess` (denegar todo, sin CGI, sin handler `.php`); se sirven desde PHP con `nosniff` + CSP `sandbox`. Un PNG con PHP al final se guarda como imagen y no se ejecuta. Exceder `post_max_size`/`upload_max_filesize`/`DGA_STORAGE_MAX_BYTES` → 413 en español | `Dga\Storage\Storage` | t06, t32 |
| SQL | Todo parametrizado (prepares nativos, sin multiconsulta); identificadores solo de la lista blanca del esquema; filtros y orden validados | `Dga\Db`, `Dga\Rest\Consulta` | t04 |
| Datos | Nada se borra (405 + bitácora + alerta a Dirección), tablas de solo inserción, 50 triggers opcionales, bitácora sin hashes ni tokens y sin fotos en línea, FK sin `CASCADE` | `RestController`, `Audit`, `m004`, `m201`, `m203` | t05, t09 |
| Separación de funciones | Quien cotiza no aprueba; solo `admin` asigna roles de aprobación/tesorería/cuentas por pagar/dirección/compras y topes; ligas de aprobación de un solo uso que no permiten saltarse el tope; Dirección y `admin` **no** leen las ligas vivas | guards de `Domain/Compras`, `dga_politicas.php` | t21–t28 |
| Catálogo de proveedores | **Quién crea y quién corrige:** Adquisiciones crea proveedores y solo edita nombre comercial, dirección fiscal, CP y notas de uno existente (error 400 «Adquisiciones no cambia…»); razón social, RFC, CLABE, tipo, forma de pago y baja/reactivación solo `cuentas_por_pagar`, `finanzas` y `admin` (guard **y** política por columnas). Baja = `activo=0` con motivo obligatorio; `DELETE` → 405 + bitácora + alerta a Dirección (el trigger de la base tampoco copia la CLABE al registro del intento). RFC único; CLABE de 18 dígitos con dígito verificador; CP de 5. Todo cambio, con la CLABE y el RFC antes/después, queda en `inv_bitacora`. **Compuerta y candado:** sin proveedor activo y completo no se pide la autorización; `proveedor_id` y `forma_pago` quedan congelados desde `en_autorizacion`. **Lectura:** solo `admin, adquisiciones, finanzas, tesoreria, cuentas_por_pagar` (ver límite H4) | `ProveedoresGuard`, `Proveedores`, `RequisicionesGuard`, `dga_politicas.php` | t29 |
| Canal de pago | `entrega_efectivo` solo en compras de efectivo (Tesorería); `transferencia` solo en compras de transferencia y `pago_tarjeta` solo en tarjeta (únicamente Cuentas por pagar; Tesorería y `admin` no registran esos). `fondeada`: Tesorería solo efectivo, Cuentas por pagar solo transferencia/tarjeta, y exige el movimiento del tipo correspondiente. Transferencia y tarjeta exigen referencia (folio, o **exactamente 4 dígitos** de la tarjeta) y comprobante; no se acepta un número de tarjeta completo (revisión por formato y suma de Luhn en referencia, notas, receptor y familia de gasto) | `DineroGuard`, `Reglas`, `dga_politicas.php` | t29 |
| Ligas públicas y proveedor | `cmp_ver_para_aprobar` muestra al aprobador `proveedor {nombreComercial, razonSocial, rfc, tipo, formaPago, destino}` y **nunca** CLABE, dirección fiscal ni CP (una liga es un token portable); el aviso `pago_pendiente` tampoco los lleva; el seguimiento público del solicitante no muestra proveedor | `Servicios/Autorizacion.php`, `Servicios/Requisiciones.php` | t29 |
| Compra menor (registro sin cotización) | **Por qué no puede esquivar el monto:** una compra sin cotización solo se acepta por debajo de `cmp_config.umbral_sin_cotizacion` ($100 de fábrica) y el control está **en el servidor**, no en la pantalla: al pasar a `en_autorizacion` (REST o `cmp_cambiar_estado`) `Reglas::problemaRegistro` compara el monto de la cotización elegida —el **total comparable, con IVA**, a centavos— con el umbral y rechaza si es **igual o mayor** (mensaje «Una compra menor (solo registro) aplica únicamente por debajo de $100; para este monto registra una cotización completa.»). Exige el precio de **todas** las partidas (con precios a medias el monto se subestimaría) y, como las cotizaciones y sus precios quedan congelados al salir de «en cotización» (`BloqueoGuard`), tampoco se pueden cambiar después de pedir la autorización. `CotizacionesGuard` permite **un solo registro activo** por requisición y lo hace **excluyente** con las cotizaciones normales activas (serializa las altas con `SELECT … FOR UPDATE`), así que no se puede ocultar una cotización cara junto a un registro barato. Solo `admin` y `adquisiciones` escriben `es_registro` (política de la tabla). Lo que ve Finanzas lo impone el servidor: `cmp_ver_para_aprobar` devuelve `esRegistro` y `umbralSinCotizacion` (y, para las tres cotizaciones, `excepcionCotizaciones`, `cotizacionesCompletas`, `cotizacionesRequeridas` y `umbralCotizacionSimple`) y la leyenda «Compra menor (menos de $100): sin cotización, solo registro» va en la liga y en los correos. **Límite honesto:** la compra sigue necesitando la autorización de Finanzas; lo que cambia es que ya no hay cotizaciones que comparar, así que la protección es el tope por monto y la bitácora (todo cambio de cotización y de `cmp_config` queda con antes/después). Si Finanzas sube `umbral_sin_cotizacion`, se amplía la zona sin cotización: es un cambio que solo hace `admin` y queda en la bitácora | `CotizacionesGuard`, `Reglas::problemaRegistro` / `requisitosEstado`, `Servicios/Autorizacion.php`, `dga_politicas.php` | t33 |
| Tres cotizaciones por monto (y su excepción) | **El servidor las exige** (antes solo la pantalla): al pasar a `en_autorizacion` (REST o `cmp_cambiar_estado`) `Reglas::problemaCotizaciones` rechaza una compra de **$1,000 o más** (el umbral `umbral_cotizacion_simple` es «menor a» estricto: $1,000.00 ya exige tres) que no tenga `cotizaciones_minimas` (3) cotizaciones **activas y completas** (precio en todas las partidas) de **proveedores distintos** (nombre comparado sin mayúsculas, acentos ni espacios), salvo excepción válida; también exige que la cotización elegida traiga precio en todas las partidas. La excepción es de tres tipos (`especializado`, `adjudicacion_directa` instruida por `ceo` o `dga`, `urgencia`) y exige justificación escrita de 15 caracteres o más. La excepción solo la escriben `adquisiciones` y `admin`, solo en `recibida`/`en_cotizacion` (tipo y justificación juntos) y queda **congelada** desde `en_autorizacion` (`RequisicionesGuard`): Finanzas aprueba con la excepción que ve en la app, en la liga y en el correo (leyenda «Excepción de cotizaciones: … — justificación»). Cada envío a autorización amparado en una excepción genera un **aviso informativo a Dirección** (`aviso_excepcion_cotizaciones`, sin token ni botones, una vez por envío). **Límite honesto:** la justificación es **texto libre**; el sistema **no verifica** que la instrucción de CEO/DGA o la especialización del producto existan: lo único que hace es dejarlo en la bitácora (con antes/después), mostrárselo a Finanzas y avisar a Dirección. Además **quien cotiza es quien elige la excepción** (Adquisiciones); el control compensatorio es que la ve Finanzas antes de autorizar y la ve Dirección. Si Finanzas sube `umbral_cotizacion_simple` o baja `cotizaciones_minimas`, se amplía la zona con menos cotizaciones: solo lo hace `admin` y queda en la bitácora | `Reglas::problemaCotizaciones` / `requisitosEstado`, `RequisicionesGuard`, `Servicios/Autorizacion.php` (`avisarExcepcionCotizaciones`), `dga_politicas.php` | t34 |
| Comandos destructivos | `migrate:fresh/refresh/reset/rollback` y `db:wipe` bloqueados; las migraciones lanzan excepción en `down()` | `DgaServiceProvider::boot`, `MigracionSql::sinReversa` | t01 |
| Correo | El envío pasa por el correo de Laravel (`Domain/Compras/Correo/Transporte`): se rechazan CR/LF/NUL en cualquier cabecera (inyección de cabeceras); fuera de localhost solo SSL implícito o STARTTLS **obligatorio** (si el servidor no lo ofrece no se envía ni la contraseña); el certificado TLS se valida por defecto (`MAIL_VERIFY_PEER=false` es `[FALLO]` en producción para `dga:diagnostico`); un destinatario fuera de `correo_dominios_permitidos` no recibe nada; las ligas de aprobación no se copian a `copias_respaldo` | `Correo/Transporte.php`, `Correo/Emisor.php`, `Correo/Outbox.php` | t30, t31 |
| Despliegue por error | `.htaccess` que niega TODO en la raíz del backend y en `app/ bootstrap/ config/ database/ routes/ storage/ tests/`; `public/.htaccess` solo deja ejecutar `index.php` (niega cualquier otro `.php`, `root.local.php`, `.env/.ini/.log/.sql/.md/.json/.bak/.lock`…) y sin listado de directorios | los `.htaccess` | t32 (revisión estática del contenido) |

Una prueba cubre el comportamiento descrito; la última corrida completa en el equipo de desarrollo pasó íntegra (ver el inicio de este documento). Repítala en su entorno antes de dar por buena una instalación.

## 4. Límites conocidos (decisión para TI / Dirección)

### H6 — La lectura por la API es más amplia que lo que muestra la pantalla
El alcance por perfil (qué ve cada rol: menú, Inicio, alertas, «sin costos», «solo sus solicitudes») se aplica **en la aplicación**
(`quasar-app/src/lib/access.js`). El motor de permisos (`config/dga_politicas.php`) conserva las políticas de lectura de Postgres, que permiten a
**cualquier usuario autenticado** leer muchas tablas por REST. En concreto, hoy se puede leer por la API aunque la pantalla no lo muestre:

- cualquier sesión (incluidos `solicitante` y `talento`) puede leer los equipos con su costo y usuario asignado, los cargos por pérdida, las responsivas y las solicitudes ajenas;
- `adquisiciones` puede leer completos `cmp_dinero`, `cmp_aprobaciones` y `cmp_cotizaciones`;
- la liga de seguimiento de cada requisición (`cmp_requisiciones.token`) es legible para todo el personal con acceso a esa tabla (con ella, Adquisiciones podría confirmar «recibido»
  por el solicitante, aunque ese rol ya puede marcar la requisición como entregada).

«Sin costos» y «solo sus solicitudes» son hoy **solo de pantalla**. Son pocas cuentas internas de confianza; si Dirección quiere que sea también una barrera real, hay que acotar las
políticas de `select` en `config/dga_politicas.php` (trabajo de unas horas, con pruebas: `GUIA_PARA_DESARROLLO.md`, «Cambiar quién puede qué») **antes de dar cuentas a mucha gente**.

### H4 — La API entrega la CLABE completa a todo rol que puede leer el catálogo de proveedores
Misma familia que H6. La política de `cmp_proveedores` (`config/dga_politicas.php`) decide **qué filas** ve cada rol, no **qué columnas**. Por eso `admin`, `adquisiciones`, `finanzas`, `tesoreria` y `cuentas_por_pagar` reciben la `clabe` completa por `GET /api/rest/cmp_proveedores`.
La pantalla sí la **enmascara** (últimos 4 dígitos) a Adquisiciones y Tesorería y solo la muestra completa, con botón de copiar, a Cuentas por pagar, Finanzas y Dirección; pero eso es solo de pantalla, igual que «sin costos». También queda en `inv_bitacora` (antes/después de cada cambio), que leen `admin` y `finanzas`.
Quien compra (Adquisiciones) **no puede cambiar** la CLABE, pero con un token de su sesión sí podría **leerla** por la API. Si Dirección quiere que no la reciba, hay que añadir al motor un ocultamiento **por columna y por rol** (receta 3.3, opción (c), en `GUIA_PARA_DESARROLLO.md`; hoy `ocultas` esconde una columna para todos) o, como paso intermedio, quitar a `adquisiciones` y `tesoreria` de la lectura de `cmp_proveedores`
(cuidado: Adquisiciones necesita buscar y reutilizar proveedores en la pantalla de autorización, y Tesorería ve el catálogo; habría que ajustar el front y las pruebas). **Dónde NO viaja:** la liga pública de aprobación y los correos nunca llevan CLABE, dirección fiscal ni CP.

### Otros límites conocidos del catálogo de proveedores y del ruteo de pagos
Son decisiones de alcance, no fallas; consérvelos a la vista al administrar la plataforma.
- **Baja de un proveedor con compras abiertas:** un proveedor con requisiciones en curso puede darse de baja sin aviso. La baja **no** bloquea el pago ya pendiente ni la compra en proceso (la requisición conserva su `proveedor_id`); solo impide elegirlo para compras **nuevas**.
- **Requisiciones antiguas:** las que ya estaban en `en_autorizacion` sin proveedor del catálogo (anteriores a esta versión) no se bloquean retroactivamente; la compuerta aplica al pedir una autorización nueva.
- **RFC genéricos:** `XAXX010101000` y `XEXX010101000` son válidos pero, como el RFC es único, solo **un** proveedor puede usar cada uno (los demás se registran sin RFC, si son remisión, o con su RFC real).
- **Detección de número de tarjeta:** el rechazo de un número completo es por formato (13 a 19 dígitos) y suma de Luhn; no sustituye la disciplina de capturar solo los 4 últimos dígitos.
- **Doble aviso `alerta_finanzas` (front):** al autorizar con alerta de sobrecosto, tras un bloqueo previo, el front puede encolar dos veces ese aviso. Es lógica del front (`quasar-app/src/lib/compras/outbox.js`), sin efecto sobre dinero ni permisos.
- **Orden de los mensajes en `cmp_dinero`:** según el orden de las validaciones, un movimiento no permitido puede recibir un 400 (regla de negocio) antes que el 403 (permiso). Ambos lo rechazan; solo cambia el mensaje.
- **Lecturas que el front no pide:** el front ya no pide a la API las tablas que el rol no puede leer (lista explícita `canReadTabla` / `TABLAS_SIN_LECTURA` en `quasar-app/src/lib/access.js`); si una política cambia y un rol recibe 403 en una tabla que el front sí pide, solo se registra con `console.warn` (no afecta al usuario) y hay que ajustar esa lista. Con backend real, el front recarga la página al cerrar sesión (y al terminar la sesión sola) y vacía las cachés entre usuarios.
- **Excepción de cotizaciones: texto libre y sin verificación externa.** Ver la fila «Tres cotizaciones por monto» de la sección 3: el sistema valida el formato (tipo del catálogo, justificación de 15 caracteres o más, `ceo`/`dga` en la adjudicación directa) pero no comprueba que la instrucción exista ni que el producto sea realmente especializado. La compensación es de proceso: Finanzas la ve antes de autorizar, Dirección recibe el aviso y todo queda en `inv_bitacora`. Dirección debe revisar los avisos `aviso_excepcion_cotizaciones` (si el directorio no tiene un participante activo con rol `direccion` y correo válido, nadie los recibe).
- **Correo `pago_pendiente`:** llega al correo del participante con rol `cuentas_por_pagar`. Si el directorio no tiene uno activo (o su correo no está en `correo_dominios_permitidos`), nadie recibe el aviso aunque la cola de la pantalla sí lo muestre: `dga:diagnostico` lo señala.

### Triggers opcionales
En hosting compartido lo más probable es que `CREATE TRIGGER` falle (error 1419/1227 con registro binario activo). La API es la barrera principal y funciona igual; los triggers solo protegen contra quien
escriba **directo en la base** (phpMyAdmin, otro cliente). Compense: proteja el acceso a hPanel/phpMyAdmin y use el usuario de BD restringido (abajo). `php artisan dga:diagnostico` muestra cuántos triggers hay.

### TRUNCATE y usuario de BD sin DROP/DELETE
MySQL no permite triggers de `TRUNCATE`; InnoDB rechaza el `TRUNCATE` de una tabla referenciada por una FK, pero no el de tablas «hoja» (p. ej. `cmp_historial`). La cobertura es usar para la web un usuario con solo
`SELECT, INSERT, UPDATE` (las rutinas de `auth_*` que purgan registros viejos son «mejor esfuerzo» y siguen funcionando sin `DELETE`) y un usuario aparte con permisos de esquema para `migrate`/`dga:triggers`. Nota práctica:
con **un solo** `.env`, el planificador y la web usan el mismo usuario; para correr migraciones con el otro usuario hay que dárselo solo a ese comando (variables de entorno o `--env`). **No verificado** (ver §6).

### `php artisan down` devuelve HTML
El modo mantenimiento de Laravel se ejecuta antes de arrancar la aplicación (`public/index.php` incluye `storage/framework/maintenance.php`) y su respuesta es una página **HTML**, no el JSON del contrato. El front la reportará como
«respuesta inesperada (no es JSON)». Es una limitación de diseño de Laravel; evite `down` o avise a los usuarios antes.

### Sin 2FA ni recuperación de contraseña
Cuentas solo por consola; sesión de 8 h (renovable hasta 7 días); cambio de contraseña/rol/desactivación invalida sesiones. Use contraseñas largas y únicas, sobre todo para Dirección y Finanzas.

### Límite de tasa de ventana fija
En el cambio de ventana un cliente puede hacer hasta 2× el máximo en pocos segundos. Detrás de un NAT corporativo comparten cupo (los valores de fábrica son holgados). No sustituye a un WAF/Cloudflare.

### Fotos en línea
Las fotos de las requisiciones/auditorías públicas se guardan como *data URL* en la base (no pasan por el filtro MIME de Storage). El servidor valida el prefijo `data:image/(png|jpeg|webp);base64,` y el tamaño, pero no decodifica la imagen
(el navegador las muestra en `<img>`, donde no ejecutan código). Una requisición con muchas fotos puede rebasar el límite de 1.5 MB de JSON.

### Librería `xlsx` del frontend
`npm audit` reporta 1 vulnerabilidad **alta** (prototype pollution y ReDoS) en la versión de `xlsx` (SheetJS) publicada en npm, **sin versión corregida ahí** (SheetJS publica las versiones corregidas solo en su sitio). Se usa para **leer** Excel/CSV
(importadores de compras y directorio) y para exportar. El riesgo es abrir un archivo malicioso; solo lo hacen usuarios autenticados internos. Opciones: (a) aceptar el riesgo mientras se importen solo archivos propios; (b) reemplazar por la versión
oficial del sitio de SheetJS (`npm i https://cdn.sheetjs.com/xlsx-<versión>/xlsx-<versión>.tgz`, revisando que sea la vigente) y volver a probar importadores y exportaciones.

### El front
El token vive en `localStorage` (cualquier XSS lo leería); el front no se auditó contra XSS ni su CSP. La API no sirve HTML, pero no puede proteger a la página que la consume.

## 5. Usuario de BD restringido (recomendado cuando todo funcione)

Con el usuario de la web: `GRANT SELECT, INSERT, UPDATE ON base.* TO 'web'@'localhost'` (más `LOCK TABLES` si su plan lo exige). Con el usuario de esquema (`migrate`, `dga:triggers`): `CREATE, ALTER, DROP, INDEX, REFERENCES, TRIGGER`
(el sondeo de triggers crea y borra una tabla temporal `_dga_probe_trg`, por eso necesita `DROP`) y, con registro binario activo, `SUPER` o `log_bin_trust_function_creators=1` para crear triggers. En Hostinger los usuarios se gestionan en hPanel → Bases de datos; **no se
verificó** que el plan permita privilegios por usuario.

## 6. Qué NO está verificado

- **Hostinger real**: Apache/LiteSpeed reales (los `.htaccess` se revisaron solo como texto), PHP 8.3 del plan, `mod_rewrite`, la cabecera `Authorization` bajo CGI/FastCGI, la ruta de PHP del cron. Probar tras desplegar: `GET /app/Dga/Config.php`, `/.env`, `/api/root.local.php`,
  `/api/.user.ini`, `/api/.htaccess` deben dar 403/404 (o la pantalla de la SPA si es un 200 con su página, pero nunca código ni datos).
- **MariaDB 10.6**: el SQL está escrito en el subconjunto común, pero no se corrió contra MariaDB (riesgos: `DEFAULT ('[]')` en JSON, `JSON_CONTAINS` en `CHECK`, columna generada, detección de JSON).
- **El error 1419 real** de hosting compartido: solo se simuló (`DGA_TEST_SIN_TRIGGERS=1`); y los **triggers en compartido**.
- **SMTP real** del proveedor (entrega, spam, límites de envío por hora/día): solo se probó contra un servidor SMTP de pruebas.
- **El usuario de BD sin DROP/DELETE** y `TRUNCATE`; el privilegio por usuario del plan.
- **`config:cache` / `route:cache`**: no se probaron; no son necesarios.
- **`php artisan down`** en ejecución (descrito por diseño de Laravel).
- **La suite completa en su entorno**: la cifra de arriba (4,514) es de la máquina de desarrollo; repítala donde se vaya a operar. El recorrido en pantalla del catálogo de proveedores y los pagos (10 perfiles contra la API Laravel real) se hizo en local, no en Hostinger.
- **El front completo contra el hosting real**, HEIC, y la auditoría del front contra XSS.
- **Límites de Hostinger** (correos por hora, procesos, memoria): no se midieron.
