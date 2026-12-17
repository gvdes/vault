# ARQUITECTURA — backend Laravel 13

Cómo está construida la API de la Plataforma DGA (Inventarios + Compras Indirectas). Está escrito para quien conoce Laravel y PHP pero no
este proyecto. Lo que aquí se afirma se verificó leyendo el código y con `php artisan` (solo lectura). Si cambia el código, cambie este
documento. Para **hacer cambios** use `GUIA_PARA_DESARROLLO.md`; para **instalar** `DEPLOY_HOSTINGER.md`; para **seguridad** `SEGURIDAD.md`.

## 1. Idea general en un minuto

- Laravel 13.39 (PHP ^8.3, MySQL 8 / MariaDB 10.6) es la **envoltura**: arranque, rutas, middleware, errores, `.env`, consola (`artisan`),
  planificador de tareas (`schedule:run`) y migraciones.
- El **motor de reglas** vive en `app/Dga/` (namespace `Dga\`, autoload PSR-4 en `composer.json`). No usa Eloquent ni modelos: es un motor
  **genérico** que lee el esquema de la base (`information_schema`) y expone las tablas por una API estilo PostgREST, con permisos
  declarativos, guards (reglas de negocio) y bitácora.
- El frontend (`quasar-app/`, Vue 3 + Quasar en **JavaScript**) habla con `/api/...`. El contrato HTTP (rutas, formas de error, mensajes en
  español) es el mismo que tenía el backend PHP original (`backend-php/`, que queda solo como referencia); por eso el front no cambió.
- Los controladores son delgados: validan la ruta y delegan en `app/Dga/`.

```
Petición ─> public/index.php ─> Laravel (bootstrap/app.php)
              middleware global: CabecerasSeguridad > HandleCors > PreventRequestsDuringMaintenance > PrepararPeticion
              routes/api.php ─> [LimitarCuerpo] [AutenticarDga] ─> Controlador (app/Http/Controllers/Dga)
                                                                       │
        Rest / Rpc / Storage / Auth  (app/Dga) ─> Policy (permisos) ─> Writer (tipos > guards > SQL > bitácora) ─> MySQL
Errores: cualquier excepción ─> App\Exceptions\ErroresApi ─> {message, code, details, hint}
```

## 2. Reglas de oro (no se rompen)

1. **Nada se borra.** No existe `DELETE` en la API (405 + bitácora + alerta a Dirección). `Writer` no tiene método para borrar. Las
   migraciones no tienen reversa y los comandos destructivos de Laravel están bloqueados (ver §14).
2. **La aplicación PHP es la barrera principal.** Los triggers de la base son defensa en profundidad **opcional** (pueden no instalarse en
   hosting compartido).
3. **Todo SQL va parametrizado.** Los identificadores (tablas/columnas) salen de la lista blanca del esquema y de `config/dga_politicas.php`,
   nunca del cliente (`Db::id()` además valida el nombre).
4. **Toda escritura pasa por `Dga\Writer`** (tipos → guards → SQL → guards after → bitácora). Una RPC se salta el motor de permisos
   (`Policy`) pero **no** los guards.
5. **Los mensajes de las reglas de negocio están en español y son estables**: el front los muestra tal cual. Cambiar un texto es cambiar el
   contrato (ver `GUIA_PARA_DESARROLLO.md`, §«Lo que no debe romperse»).
6. **La bitácora (`inv_bitacora`) es inmutable**: la API no la modifica y los triggers (si están instalados) la protegen.

## 3. Mapa de carpetas

```
backend-laravel/
├── artisan · composer.json/.lock · .env.example · .htaccess (niega todo) · README.md
├── app/
│   ├── Http/Controllers/Dga/     AuthController · RestController · RpcController · StorageController · SaludController · OpcionesController
│   ├── Http/Middleware/          AutenticarDga · CabecerasSeguridad · LimitarCuerpo · ModuloCompras (interruptor de Compras, §9.4) · PrepararPeticion
│   ├── Exceptions/ErroresApi.php cualquier excepción → {message, code, details, hint}
│   ├── Providers/DgaServiceProvider.php   arranca el motor (config, CORS, log, registro de guards/RPC, DB::prohibitDestructiveCommands)
│   ├── Console/Commands/         DgaUsuario · DgaDiagnostico · DgaTriggers · DgaIntentosBorrado · DgaGenerarInstalador
│   └── Dga/                      EL MOTOR (namespace Dga\)
│       ├── Config · Ctx · Db · Writer · Clock · Log
│       ├── Auth/ (Auth, Jwt) · Http/ (Entrada, Salida, RateLimit, BolsaCabeceras) · Errors/ApiError
│       ├── Schema/ (Schema, Tabla, Col, Tipos)  · Rest/ (Rest, Consulta)  · Policy/ (Policy, Predicados)
│       ├── Guards/ (TableGuard, BaseGuard, Guards) · Rpc/ (Rpc, Params, Ejemplos) · Audit/ (Audit, IntentosBorrado)
│       ├── Storage/Storage.php · Support/ (Dec, Defaults, Env, Ids, MigracionSql, SqlSplitter)
│       └── Domain/
│           ├── Inventario/  guards, RPC (VerificarQr, TrasladarMaterial, AuditoriaPublica…) y registro.php
│           └── Compras/     Guards/ (incl. CotizacionesGuard), Servicios/ (Requisiciones, Autorizacion), Reglas (incl. compra menor), Proveedores (catálogo), Aprobadores, Montos, Cfg, Correo/ y registro.php
├── config/
│   ├── dga.php                   TODOS los ajustes de la plataforma (salen de .env con valores por defecto seguros)
│   ├── dga_politicas.php         motor de permisos por tabla y rol
│   └── app · cache · cors · database · filesystems · logging · mail · queue · session   (de Laravel, recortados)
├── routes/ api.php · console.php (planificador)
├── database/
│   ├── migrations/               15 clases Laravel; cada una ejecuta un archivo de database/sql/
│   ├── sql/                      m001…m205 y m103…m105: el SQL real (esquema, semillas, triggers; m103–m105 se aplican después de m205, §13)
│   ├── install_completo.sql · install_sin_triggers.sql · install_solo_triggers.sql   (GENERADOS; instalación por phpMyAdmin)
│   └── semilla_participantes.ejemplo.sql   plantilla SIN datos reales
├── public/ index.php · .htaccess · .user.ini      (única carpeta que se publica; en Hostinger va a public_html/api/)
├── storage/ · bootstrap/cache/                    escribibles por PHP; fuera de la web
└── tests/                        pruebas de aceptación en Node (31 archivos, t01…t38) + harness
```

Rutas registradas (`php artisan route:list`; son exactamente 10):

| Método | Ruta | Controlador |
|---|---|---|
| GET/HEAD | `/api/salud` | `SaludController` |
| POST | `/api/auth/login` · `/api/auth/refresh` · `/api/auth/logout` | `AuthController` |
| GET/HEAD | `/api/auth/session` | `AuthController@session` |
| cualquiera | `/api/rest/{tabla}` | `RestController@atender` |
| cualquiera | `/api/rpc/{nombre}` | `RpcController@ejecutar` |
| cualquiera | `/api/storage/{bucket}` · `/api/storage/{bucket}/{ruta}` | `StorageController@atender` |
| OPTIONS | `/api/{ruta}` | `OpcionesController` (204 vacío si no es un preflight de CORS) |

Las rutas `rest`, `rpc` y `storage` aceptan todos los verbos a propósito: el controlador decide (DELETE/PUT → 405 con bitácora y alerta). El
resto de la plataforma no tiene vistas ni sesión: Laravel se usa sin estado (`SESSION_DRIVER=array`, `QUEUE_CONNECTION=sync`).

## 4. Contrato HTTP

Base `/api`. Todas las respuestas llevan `Cache-Control: no-store` (salvo los archivos), `X-Content-Type-Options: nosniff`,
`X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`,
`Cross-Origin-Resource-Policy: cross-origin` y, solo si la petición llegó por HTTPS, `Strict-Transport-Security` (1 año). Las pone
`CabecerasSeguridad` (el middleware más externo: cubre también el preflight y las respuestas de error).

### 4.1 Autenticación (JWT propio, sin cookies)

| Ruta | Qué hace |
|---|---|
| `POST /auth/login {username, password}` | `200 {access_token, token_type:"bearer", expires_in:28800, user:{id,username,display_name,role,participante_id}}` |
| `GET /auth/session` | valida el token; devuelve `{user, ahora}` |
| `POST /auth/refresh` (sin cuerpo, `Authorization: Bearer`) | renueva la sesión: misma forma que el login, otro `jti` y 8 h más |
| `POST /auth/logout` | revoca el `jti` del token (200 `{ok:true}`) |
| `GET /salud` | `{ok:true, modulos:{compras:bool}}` si la base responde (público; solo publica qué módulos están activos, §9.4) |

- Token **JWT HS256** (`Dga\Auth\Jwt`; solo `alg=HS256`, firma comparada en tiempo constante). Claims: `iss, sub, role, jti, iat, ims, ses, exp`.
  El secreto es `DGA_JWT_SECRET` (`dga.jwt.secret`): si está vacío, tiene menos de 32 caracteres o empieza por `CAMBIAR`, el servicio **falla
  cerrado** (500). Vigencia `DGA_JWT_TTL` = 28800 s (8 h).
- **El rol y `activo` se leen de la base en cada petición** (`Auth::desdeToken`), no del token. Cambiar rol/contraseña o desactivar con
  `dga:usuario` fija `profiles.token_valido_desde` y los tokens emitidos antes dejan de valer al instante.
- **Renovación** (`/auth/refresh`): exige un token válido (firma, vigencia, no revocado, usuario activo, emitido después del último cambio de
  seguridad). El token anterior queda revocado `DGA_JWT_REFRESH_GRACIA` s después (60) para no romper pestañas ni peticiones en vuelo.
  Tope absoluto de sesión `DGA_JWT_REFRESH_MAX` = 604800 s (7 días; 0 = sin tope), contado desde el login original (claim `ses`); superado →
  `401 session_too_old`. El front la pide solo si faltan < 1 h, el usuario estuvo activo y una sola a la vez.
- **Anti fuerza bruta**: 5 fallos / 15 min por usuario+IP y 30 por IP (`DGA_LOGIN_*`) → `429 too_many_attempts` con `Retry-After`; mensajes
  genéricos y `password_verify` siempre se ejecuta (contra un hash falso si el usuario no existe). Tablas `auth_intentos`, `auth_revocados`.
- **No hay registro público ni recuperación de contraseña**: las cuentas las crea Desarrollo con `php artisan dga:usuario`.

### 4.2 Formas de error

Siempre JSON `{message, code, details, hint}` (nunca HTML), construido por `App\Exceptions\ErroresApi` desde un `Dga\Errors\ApiError`:

| HTTP | Cuándo | `code` típico |
|---|---|---|
| 400 | validación o regla de negocio (`ApiError::regla()` → `P0001`), filtro inválido, JSON inválido | `P0001`, `PGRST100/102/204`, `22P02`, `23502`, `23514` |
| 401 | sin sesión, token inválido/expirado/revocado, usuario inactivo | `PGRST301`, `PGRST303`, `invalid_credentials`, `session_too_old` (con `WWW-Authenticate: Bearer`) |
| 403 | su rol no puede (motor de permisos) o regla de la base | `42501` |
| 404 | ruta, tabla o función inexistente; tabla no declarada en las políticas | `PGRST404`, `PGRST205`, `PGRST202` |
| 405 | `DELETE`/`PUT` en REST/archivos; otro verbo en RPC; verbo en login/refresh (con `Allow: GET, POST, PATCH, OPTIONS`) | `42501`, `PGRST117` |
| 406 | se pidió un objeto único y hay 0 o más de 1 filas | `PGRST116` |
| 409 | duplicado (`23505`), referencia inválida/relacionada (`23503`), concurrencia (`40001`), archivo ya existente | |
| 413 | cuerpo > `DGA_MAX_CUERPO` (2 MB) o archivo demasiado grande | `PGRST413` |
| 414 / 415 | consulta > 64 KB · tipo de archivo no permitido | `PGRST100` / `PGRST415` |
| 429 | login bloqueado o límite de tasa por IP (con `Retry-After`) | `too_many_attempts`, `too_many_requests` |
| 500 | error no previsto: `{message:"Error interno del servidor.", code:"XX000"}`; con `DGA_ENTORNO=produccion` `details` va `null` y el detalle solo va al log | `XX000` |
| 503 | base ocupada (1205) o mantenimiento que llegó hasta Laravel | `55P03`, `XX000` |

Los errores de MySQL se traducen a mensajes en español en `Dga\Db::traducir()` (1062→409, 1452→409, 1048→400, 3819→400, 1406→400…). Los
`SIGNAL` de los triggers `45001` (borrado) → 403 y `45000/45002` → 400. Una excepción de negocio se lanza con `ApiError::regla('mensaje')`.

**Importante — modo mantenimiento:** `php artisan down` escribe `storage/framework/maintenance.php`, que `public/index.php` ejecuta **antes** de
arrancar Laravel; esa página es **HTML**, no el JSON del contrato (el front la reportará como «respuesta inesperada»). Para dar de baja el
servicio de forma ordenada avise a los usuarios y no use `down` si necesita que el front reciba JSON. (No se probó en ejecución; es
el comportamiento de diseño de Laravel y de `public/index.php`.)

### 4.3 REST (subconjunto de PostgREST que usa el front)

`GET/POST/PATCH /api/rest/{tabla}`. Solo las tablas declaradas en `config/dga_politicas.php` (35 de las 41 tablas de la plataforma); las demás dan 404.

- `select=a,b` o `*` (sin recursos embebidos ni alias).
- Filtros `col=op.valor`: `eq neq gt gte lt lte like ilike` (`*` = comodín), `in.(a,"b c")`, `is.null|true|false|not_null`, `cs`/`cd` (columnas JSON),
  negación `not.`, `or=(…)`, `and=(…)`, `not.or`, anidados (profundidad limitada) y varios filtros sobre la misma columna.
- `order=col.desc.nullslast,col2`; `limit`/`offset` (tope `DGA_MAX_FILAS` = 1000); `Prefer: count=exact` → `Content-Range: 0-9/118` (sin count: `0-9/*`).
- Objeto único: `Accept: application/vnd.pgrst.object+json` o `?__single=1` (`?__maybe=1` → `null` si no hay).
- `POST`: un objeto o un arreglo (hasta `DGA_MAX_FILAS_ESCRITURA` = 1000), devuelve las filas creadas (`Prefer: return=minimal` → 201 vacío);
  upsert con `?on_conflict=col` y `Prefer: resolution=merge-duplicates|ignore-duplicates` (exige permiso de insert **y** update).
- `PATCH ?filtro`: **exige filtro** (no actualiza toda la tabla), devuelve las filas (`return=minimal` → 204); la clave primaria no se modifica.
- No soportado (400 claro): `fts`, `ov`, embebidos, alias. Columna o tabla no declarada → 400/404.
- Una escritura REST es **una transacción** (todas las filas de la petición o ninguna).

La consulta se parsea a mano (`Dga\Http\Entrada`) porque PHP pierde las claves repetidas (`col=gt.1&col=lt.5`) que usa PostgREST.

### 4.4 RPC

`POST /api/rpc/{nombre}` con un cuerpo JSON de parámetros (`p_*` o `payload`). Respuesta = el JSON que devuelve la función registrada. **15 funciones**
(verificado cargando el registro):

| Pública (sin sesión) | Con sesión (cualquier rol; las reglas por rol las aplican los guards) |
|---|---|
| `verificar_equipo`, `verificar_material`, `trasladar_material`, `auditoria_publica_obtener`, `auditoria_publica_marcar`, `auditoria_publica_enviar`, `cmp_crear_requisicion`, `cmp_consultar_requisicion`, `cmp_formulario_publico`, `cmp_directorio_publico`, `cmp_confirmar_recibido`, `cmp_ver_para_aprobar`, `cmp_aprobar_por_token` | `cmp_cambiar_estado`, `cmp_solicitar_autorizacion` |

El catálogo de proveedores **no agregó RPC** (siguen siendo 15): se usa por REST (`/api/rest/cmp_proveedores`) y `cmp_ver_para_aprobar` ahora incluye el bloque `proveedor` (ver §9).
La compra menor y las tres cotizaciones (§9.2) tampoco agregaron RPC: `cmp_ver_para_aprobar` suma `esRegistro` (booleano, en **cada** cotización del arreglo `cotizaciones`) y, en la raíz del payload, `umbralSinCotizacion` (por omisión 100), `excepcionCotizaciones` (`{tipo, instruidaPor, justificacion}` o `null`), `cotizacionesCompletas`, `cotizacionesRequeridas` y `umbralCotizacionSimple` (por omisión 1000). Son campos **nuevos** respecto al Postgres original: la prueba diferencial `t27` los quita de la comparación y `t33`/`t34` los verifican.

Las RPC devuelven **las claves exactas** que ya consumía el front (payloads de compras en camelCase —`solicitanteId`—, auditoría y el resto en
snake_case): no normalizar. Cada RPC corre en **una transacción** con el contexto de auditoría ya fijado. Las públicas llamadas sin sesión
pasan por el límite de tasa por IP (§12).

### 4.5 Storage (archivos)

`POST /api/storage/{bucket}` (multipart `file` + `path`) → `201 {bucket,path,size,mime,url,subido_por,subido_at}`; `GET /api/storage/{bucket}/{ruta}` los sirve.
Buckets (`config/dga.php`): `inventario-fotos`, `inventario-facturas`, `inventario-responsivas` — lectura pública. Suben `admin, capturista, mantenimiento,
adquisiciones`; en **`inventario-facturas`** (que también guarda los comprobantes de compra y de pago de Compras: `cmp_compras.ticket_url`, `cmp_dinero.archivo_url`) suben además **`tesoreria`**
(comprobación del gasto en efectivo) y **`cuentas_por_pagar`** (comprobante de la transferencia o del pago con tarjeta). Ruta: `[A-Za-z0-9._-]`, ≤ 6 segmentos, sin `..` ni segmentos que empiecen por punto. Solo jpg/jpeg/png/webp/gif/heic/heif/pdf **y** el
contenido (finfo) debe coincidir; máximo `DGA_STORAGE_MAX_BYTES` (10 MB; suba también `upload_max_filesize` y `post_max_size` de PHP: si la
petición los excede la API contesta 413 en español). Creación exclusiva (`fopen 'xb'`): **nunca sobrescribe** (409) **ni borra** (405). Se sirven
desde PHP con `nosniff`, CSP `sandbox` y caché inmutable. Los archivos viven en `DGA_STORAGE_RUTA` (por omisión `storage/app/dga/files`), fuera de la web.

### 4.6 CORS y proxy

`config/cors.php` + `DGA_CORS_ORIGENES` (lista exacta separada por comas; vacío = ningún origen, correcto cuando la app y la API comparten dominio).
Métodos GET/POST/PATCH/OPTIONS; nunca `Access-Control-Allow-Credentials` (el token va en `Authorization`). Detrás de un proxy/CDN de confianza
ponga `DGA_CONFIAR_PROXY=true`: se toma la **última** dirección de `X-Forwarded-For` (la que añade el proxy), nunca la primera.

## 5. Contexto, transacciones y reloj

- **`Dga\Ctx`** (lo reciben guards y RPC): `db`, `cfg`, `actorId`, `actorNombre`, `rol` (`'anon'` sin sesión; `'sistema'` en cron/CLI),
  `participanteId`, `via` (`api|rpc|cron|cli`), `ip`; métodos `esAnon()`, `tieneRol(...)`, `ahora()`, `conEtiqueta('Auditor externo')` (etiqueta de actor
  de las RPC públicas), `Ctx::sistema($db,$cfg,'nombre')`.
- **Contexto de auditoría en la base**: antes de cada escritura (REST, RPC, subida) `Audit::fijarActor` fija `@actor_id, @actor_nombre, @actor_rol,
  @actor_via` y los limpia al terminar; los triggers los leen para registrar quién intentó borrar. En CLI/cron llámelo usted.
- **Transacciones**: una por petición de escritura REST, una por RPC. `Db::tx(fn)` anida con `SAVEPOINT`. Un `ApiError` revierte todo, incluido lo
  que escribieron los guards.
- **Conexión**: `Db` reutiliza el PDO de la conexión `mysql` de Laravel (`config/database.php`): utf8mb4/`utf8mb4_unicode_ci`, zona `+00:00`,
  `sql_mode` estricto (`STRICT_ALL_TABLES,…`), prepares nativos. Un valor demasiado largo es un error, nunca se trunca en silencio.
- **Reloj**: use SIEMPRE `Dga\Clock::ahora()` / `Clock::iso()` / `Clock::sql()`; nunca `NOW()` de SQL ni `new DateTime()` en reglas de negocio.
  Todo es **UTC** (`config/app.php` `timezone = UTC`, conexión `+00:00`, `DATETIME(3)`). Salida: `"2026-10-26T22:58:31.852Z"`. La hora de México
  (`America/Mexico_City`) se usa **solo al dar formato a texto** (correos, alertas) y para el «día» del límite diario de correos. En pruebas, con
  `DGA_TEST_PERMITIR_RELOJ=true`, la cabecera `X-DGA-Now: <ISO>` fija la hora de la petición (apagado por omisión).
- **Zona horaria del navegador**: el front muestra la hora local del navegador; el horario de la empresa y los festivos de las alertas están en el
  front (`quasar-app/src/lib/inventario/alertasControl.js`), no en el backend. Los festivos **no son una lista que se mantenga a mano**: la función pura `festivosOficiales(anio)` calcula los descansos oficiales de México (LFT art. 74) de cada año y `FESTIVOS` se deriva de ella para 2024–2040 (ver `GUIA_PARA_DESARROLLO.md` §3.10).

## 6. Datos: convenciones

| Postgres (origen) | MySQL | En JSON (API) |
|---|---|---|
| text / uuid | `VARCHAR`/`TEXT` · `CHAR(36)` | string |
| jsonb, text[] | `JSON` | estructura / arreglo (`{}` se conserva como `{}`) |
| timestamptz / date | `DATETIME(3)` UTC · `DATE` | `"…Z"` · `"2026-10-26"` |
| numeric | `DECIMAL(16,4)` cantidades y unitarios; `DECIMAL(16,2)` totales; lat/lng `(10,7)/(11,7)` | number |
| boolean | `TINYINT(1)` | true/false |

- Mismos nombres de tabla y columna (snake_case). Ids de negocio son texto (`'prod-001'`, `'REQ-20260101-000001'`); `Ids::nuevo()` (milisegundos-aleatorio), `Ids::uuid()`, `Ids::token64()`.
- Comparaciones de texto insensibles a mayúsculas y acentos (`utf8mb4_unicode_ci`); `token`, `secreto_hash`, `password_hash`, `jti` usan `utf8mb4_bin`.
- `JSON null` en una columna JSON `NOT NULL` (p. ej. `cmp_config.valor`): el cuerpo `{"valor": null}` guarda el literal JSON `null`.
- `inv_equipos.numero_serie_uq` es una columna generada (índice único «parcial»: ignora vacío y `PENDIENTE-%`); no se expone.
- Dinero en PHP: use `Support\Dec` (enteros escalados, sin bcmath) o SQL `DECIMAL`; nunca sumar con `float` donde importe el centavo.
- Sin `ON DELETE CASCADE`: las claves foráneas son `RESTRICT` (nada se borra en cascada; lo comprueba una prueba).
- Tablas: 41 de la plataforma (36 de negocio de `m001`, `cmp_proveedores` de `m202`, 3 de soporte de `m002`, `auth_limite_tasa` de `m005`) + `migrations` de Laravel = **42**. (`m204` agrega solo la columna `cmp_cotizaciones.es_registro` y un parámetro en `cmp_config`; `m205` agrega dos columnas a `cmp_requisiciones`: tablas y triggers no cambian, siguen **42** y **50**. Tampoco las agregan `m103`, `m104` y `m105` de la Fase 1 «solo inventario»: solo columnas, claves foráneas y dos claves de `cmp_config`.)
  Tablas **no expuestas** por la API (sin política): `auth_intentos`, `auth_revocados`, `auth_limite_tasa`, `inv_intentos_borrado_log`, `cmp_emisor_claves`,
  `cmp_emisor_control`, `migrations`.

## 7. Motor de permisos (`config/dga_politicas.php`)

Reemplaza a las políticas RLS de Postgres. **Tabla no declarada = no expuesta (404)**; rol sin regla para el comando = 403 (401 si no hay sesión).

```php
'inv_equipos' => [
    'select' => [['roles' => ['*']]],                                        // cualquier usuario con sesión
    'insert' => [['roles' => $OPERADORES, 'donde' => [['area_familia', 'familia_id']]]],
    'update' => [['roles' => $OPERADORES, 'donde' => [['area_familia', 'familia_id']]]],
],
```

- Por tabla: `select|insert|update => [regla, …]`; las reglas se combinan con **OR** (como políticas PERMISSIVE). Regla = `roles` (`'*'` cualquier sesión,
  `'anon'` sin sesión) + `donde` (predicados AND sobre la fila; en update es la fila vieja/USING) + `check` (fila nueva/WITH CHECK; por omisión = `donde`)
  + `columnas` (columnas escribibles). `ocultas`: columnas que la API nunca devuelve ni acepta (`profiles.password_hash`, `token_valido_desde`).
- Predicados (`Dga\Policy\Predicados`): `siempre nunca igual en no_like area_familia area_equipo nulo_o_area_equipo tipo_auditoria area_auditoria
  tipo_solicitud propio_pendiente`. Para uno nuevo, agréguelo ahí (`evaluar`, y `aSql` solo si se usará para filtrar lecturas).
- Roles: `admin, capturista, mantenimiento, adquisiciones, finanzas, tesoreria, cuentas_por_pagar, talento, solicitante`.
- Diferencias deliberadas con Postgres: una fila que no cumple USING en un PATCH da **403** (Postgres la omitía en silencio); `profiles`: `admin` solo
  edita `display_name` y `participante_id` por la API (roles y contraseñas solo con `dga:usuario`); la clave primaria nunca se modifica; `registro_id`
  de la bitácora usa `id`, `folio`, `clave` o la PK compuesta.
- Sin sesión (anon) por REST solo se puede **leer** `inv_ubicaciones` e `inv_familias` y **crear** `inv_solicitudes` (formulario público). Todo lo demás
  público va por RPC acotadas.
- **Límite conocido (H6)**: la **lectura** es más amplia que lo que muestra la pantalla (ver `SEGURIDAD.md`).

## 8. Guards (reglas de negocio)

Un guard es el equivalente PHP de un trigger de Postgres: `Dga\Guards\TableGuard` (`beforeInsert`, `beforeUpdate`, `afterWrite`). Se registra por tabla en
`app/Dga/Domain/<Modulo>/registro.php`, que `DgaServiceProvider::boot()` carga en cada petición (`glob('app/Dga/Domain/*/registro.php')`).

```php
final class EquiposOperadoresGuard extends BaseGuard {                       // app/Dga/Domain/Inventario/
    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array {
        if ($ctx->tieneRol('capturista', 'mantenimiento') && Comparar::algunaDistinta(self::COLUMNAS, $viejo, $nuevo)) {
            throw ApiError::regla('Los datos de compra (modelo, serie, proveedor, factura, costo…) solo cambian por Dirección o Adquisiciones; …');
        }
        return $nuevo;
    }
}
Guards::registrar('inv_equipos', new EquiposOperadoresGuard());              // registro.php (orden de registro = orden de ejecución)
```

Las filas llegan en **representación de API** (bool, int, float, arreglos, fechas ISO `Z`). Todo corre dentro de la transacción: lanzar `ApiError`
revierte todo. Para escribir otra tabla desde un guard use `Writer::insertar/actualizar` (así sus guards y la bitácora también corren).

Guards registrados: Inventario → `inv_equipos` (`EquiposOperadoresGuard`, `EquiposSerieGuard`, `EquiposResponsableGuard`), `inv_responsivas` (`ResponsivasResponsableGuard`), `inv_ubicaciones` (`UbicacionesGuard`), `inv_cargos_perdida` (`CargosPerdidaGuard`), `cmp_participantes` (además de `ParticipantesGuard`, el candado `ParticipantesBajaGuard`; §9.5 y §9.6), `inv_materiales`, `inv_auditorias`, `inv_auditoria_items`.
Compras → `cmp_requisiciones` (transiciones legales, rol por estado, columnas por rol, historial), `cmp_aprobaciones`, `cmp_partidas`, `cmp_cotizaciones`,
`cmp_cotizacion_items` (`BloqueoGuard`: congeladas fuera de «recibida/en_cotización»; en `cmp_cotizaciones` el guard es `CotizacionesGuard`, que además de ese bloqueo aplica las reglas del registro de compra menor, §9.2; `RequisicionesGuard` congela la excepción de cotizaciones desde `en_autorizacion`), `cmp_tokens`, `cmp_participantes` (`ParticipantesGuard`: roles críticos y tope solo `admin`; `cuentas_por_pagar` es un rol crítico: Talento no lo asigna; **Adquisiciones solo administra a los solicitantes**, es decir, filas cuyos roles viejos y nuevos son exactamente `["solicitante"]`, §9.3),
`profiles`, `cmp_proveedores` (`ProveedoresGuard`: formato, obligatoriedad, RFC único, baja con motivo, separación de funciones) y `cmp_dinero` (`DineroGuard`: el canal de pago sigue la forma de pago).

## 9. Reglas de Compras (dónde vive cada cosa)

| Regla | Archivo |
|---|---|
| Transiciones de estado y qué rol lleva a cada estado | `Domain/Compras/Reglas.php` (`TRANSICIONES`, `ROLES_POR_ESTADO`) |
| Requisitos para entrar a un estado (partidas, cotización ganadora, **tres cotizaciones o excepción** por monto, **proveedor del catálogo**, aprobador elegible, dinero, compra) | `Reglas::requisitosEstado()` (con `Reglas::problemaCotizaciones()`, detalle en §9.2) |
| Catálogo de proveedores: validaciones (RFC, CLABE, CP), datos obligatorios por tipo y forma de pago, compuerta de `en_autorizacion`, destino del pago | `Domain/Compras/Proveedores.php` |
| Reglas del catálogo por rol y bitácora (RFC único, baja con motivo, separación de funciones) | `Domain/Compras/Guards/ProveedoresGuard.php` + `config/dga_politicas.php` (`cmp_proveedores`) |
| Qué movimiento de `cmp_dinero` corresponde a cada forma de pago; referencia y comprobante obligatorios | `Domain/Compras/Guards/DineroGuard.php`, `Reglas::tipoDePago()` |
| Qué rol registra el pago (`fondeada`) según la forma de pago | `Reglas::areaDePago()`, `Reglas::rolPuedeEstado()` |
| Aprobadores elegibles por **tope** (`cmp_participantes.tope_aprobacion`, inclusivo; `NULL` = sin tope) | `Aprobadores.php` |
| Monto comparable de una cotización `(Σ precio×cantidad − descuento + flete) × (1+IVA si no incluido)` | `Montos.php` (`iva_pct` en `cmp_config`) |
| Solicitar autorización: ligas de un solo uso a los elegibles + aviso informativo a Dirección si monto > `umbral_direccion` + aviso informativo a Dirección si la compra va amparada en una excepción de cotizaciones (`avisarExcepcionCotizaciones`, §9.2) | `Servicios/Autorizacion.php` |
| Crear requisición, consultar por liga, confirmar recibido | `Servicios/Requisiciones.php` |
| Lectura de ajustes (`cmp_config`) | `Cfg.php` |
| Quién administra a las personas del Directorio (`cmp_participantes`): `admin`, `talento`, `capturista` y, **solo sobre solicitantes**, `adquisiciones` (§9.3) | `config/dga_politicas.php` + `Guards/ParticipantesGuard.php` |
| Compra menor (registro sin cotización): una por requisición, excluyente con las cotizaciones normales; monto menor al umbral antes de `en_autorizacion` | `Guards/CotizacionesGuard.php`, `Reglas::problemaRegistro()` / `Reglas::requisitosEstado()` (detalle en §9.2) |

Regla vigente: **decide solo Finanzas**; basta **un** aprobador cuyo tope cubra el monto; Dirección recibe un aviso informativo (sin botones) arriba de
`umbral_direccion` y no aprueba; los CEOs ya no participan (el rol y el nivel `ceo` se conservan por compatibilidad con el historial).
`Sesion` (`Domain/Compras/Sesion.php`) lleva el «estado de sesión» que en Postgres era `set_config('cmp.*')`: úselo siempre con `Sesion::con([...], fn)`.

### 9.1 Catálogo de proveedores y ruteo del pago (Tesorería / Cuentas por pagar)

Pedido de Desarrollo Organizacional: que quien compra no decida a quién se le paga ni con qué cuenta. Se agregó en las migraciones `m202` (tabla, columnas, rol) y `m203` (trigger).

**Datos.**
- `cmp_proveedores`: `id` (texto `prv-…`), `nombre_comercial`, `razon_social`, `tipo` (`remision` | `factura`), `forma_pago` (`efectivo` | `transferencia` | `tarjeta`, la habitual del proveedor), `rfc` (**único**), `clabe`, `direccion_fiscal`, `cp`, `notas`,
  `activo`, `motivo_baja`, `creado_por`, `actualizado_por`, `created_at`, `updated_at`. CHECK de formato en la base (RFC, CLABE de 18 dígitos, CP de 5, tipo/forma coherentes, baja con motivo) como defensa; la validación completa es de la aplicación.
- `cmp_requisiciones.proveedor_id` (FK `RESTRICT` a `cmp_proveedores`); `proveedor_elegido` (texto) se conserva y el guard lo sincroniza con el nombre comercial. `forma_pago` acepta ahora `tarjeta`.
- `cmp_dinero.tipo` acepta `pago_tarjeta`; columna nueva **`cmp_dinero.referencia`** (`VARCHAR(100)`): folio o clave de rastreo de la transferencia, o **exactamente 4 dígitos** de la tarjeta. `folio_caja_chica` queda solo para el efectivo de Tesorería.
- Rol nuevo **`cuentas_por_pagar`** («Cuentas por pagar»): está en `profiles.role`, en los roles de `cmp_participantes` (recibe los avisos; lo asigna solo `admin`, Talento no) y en `dga:usuario`.

**Reglas (todas en el backend; el front las repite para mostrar el motivo antes de llamar).**
- *Tipo y forma de pago:* remisión ⇒ efectivo ⇒ Tesorería; factura ⇒ transferencia o tarjeta ⇒ Cuentas por pagar. Factura exige razón social, RFC, dirección fiscal y CP (y CLABE si es transferencia); remisión solo pide nombre comercial (lo demás es opcional pero, si se captura, se valida).
- *Formatos:* RFC `^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$` (se normaliza a mayúsculas sin espacios; los genéricos `XAXX010101000` y `XEXX010101000` cumplen y, como el RFC es único, solo un proveedor puede usar cada uno);
  CLABE de 18 dígitos con dígito verificador (pesos 3, 7, 1); CP de 5 dígitos.
- *Compuerta:* `Reglas::requisitosEstado('en_autorizacion')` llama a `Proveedores::problemaParaAutorizacion()`: la requisición debe tener `proveedor_id` de un proveedor **activo**, **completo** y **coherente** con su forma de pago.
  Mensaje base: «Registra al proveedor elegido en el catálogo (razón social, RFC, dirección fiscal, CP y CLABE si es transferencia) antes de pedir la autorización.» (se le agrega qué dato falta). Las requisiciones antiguas sin proveedor que **ya** estaban en `en_autorizacion` no se bloquean retroactivamente.
- *Candado:* `proveedor_id` y `forma_pago` solo cambian en `recibida` y `en_cotizacion` (`RequisicionesGuard`); desde `en_autorizacion` (también en espera) ya no. Para corregir, la requisición vuelve a cotización y se pide de nuevo la autorización: Finanzas aprobó **a ese proveedor y por ese canal**.
- *Separación de funciones (`ProveedoresGuard` + política por columnas):* Adquisiciones crea proveedores y, en uno existente, solo edita `nombre_comercial`, `direccion_fiscal`, `cp` y `notas` (error 400 «Adquisiciones no cambia la razón social, el RFC, la CLABE, el tipo ni la baja…»).
  Razón social, RFC, CLABE, tipo, forma de pago y baja/reactivación solo los cambian `cuentas_por_pagar`, `finanzas` y `admin`. Baja = `activo = 0` con `motivo_baja` obligatorio; `DELETE` → 405 con bitácora y alerta a Dirección. Todo cambio, con la CLABE y el RFC antes/después, queda en `inv_bitacora`.
- *Quién lee el catálogo:* `admin, adquisiciones, finanzas, tesoreria, cuentas_por_pagar`. **La API devuelve la CLABE completa a todos ellos** (la pantalla la enmascara a Adquisiciones y Tesorería; el motor filtra filas, no columnas): ver `SEGURIDAD.md`, límite H4.

**Ruteo del pago.**

| Forma de pago | Área | Aviso (`cmp_notificaciones.tipo`) | Movimiento de `cmp_dinero` | Quién lo registra |
|---|---|---|---|---|
| `efectivo` | Tesorería | `tesoreria_fondos` (solo efectivo) | `entrega_efectivo` | `tesoreria` (y `admin`) |
| `transferencia` | Cuentas por pagar | `pago_pendiente` | `transferencia` (con `referencia` y comprobante) | solo `cuentas_por_pagar` (y `admin`) |
| `tarjeta` | Cuentas por pagar | `pago_pendiente` | `pago_tarjeta` (`referencia` = 4 dígitos, y comprobante) | solo `cuentas_por_pagar` (y `admin`) |

- `DineroGuard` rechaza (400, con mensaje claro) un movimiento que no corresponda a la forma de pago de la requisición: Tesorería no registra transferencias ni tarjeta y Cuentas por pagar no registra efectivo. En transferencia y tarjeta exige `referencia` y comprobante (`archivo_url`);
  en tarjeta rechaza cualquier número de tarjeta completo (en la referencia y, por Luhn, también escondido en notas, receptor o familia de gasto). `fondeada` la lleva el área que corresponde (`Reglas::rolPuedeEstado`) y exige el movimiento del tipo correspondiente (`Reglas::requisitosEstado('fondeada')`).
- El aviso `pago_pendiente` (asunto «Pago pendiente · FOLIO», sin CLABE ni dirección fiscal) se encola a los participantes activos con rol `cuentas_por_pagar`. Si autoriza Finanzas **desde la app**, lo encola el front (`quasar-app/src/lib/compras/outbox.js`);
  si autoriza por la **liga del correo**, lo encola el backend (`Servicios/Autorizacion.php`). Los mismos dos caminos mandan `tesoreria_fondos` solo cuando la compra es de efectivo.
- La RPC pública `cmp_ver_para_aprobar` devuelve `proveedor {nombreComercial, razonSocial, rfc, tipo, formaPago, destino}` (`destino` = `tesoreria` | `cuentas_por_pagar`) y **nunca** CLABE, dirección ni CP (una liga es un token portable).
  El seguimiento público del solicitante (`cmp_consultar_requisicion`) no muestra proveedor.
- Fuera de alcance (deliberado): no hay integración con contabilidad ni con bancos, ni layouts bancarios; `cmp_proveedores` es independiente de `inv_proveedores` (proveedores de inventario de materiales): unificarlas es una posible mejora futura.

### 9.2 Reglas de cotización por monto y compra menor (migraciones `m204` y `m205`)

Decisión de Desarrollo Organizacional para Finanzas/Dirección, ya implementada y con prueba (`t33` para la compra menor, `t34` para las tres cotizaciones). `m204` introdujo la compra menor y un «mínimo una cotización para todo»; **`m205` reemplazó ese mínimo por la regla por monto de abajo** (la compra menor se conserva igual).

**Regla vigente** (monto = total comparable de la cotización elegida, IVA incluido, comparado a centavos):

| Monto | Qué se exige |
|---|---|
| **Menos de `umbral_sin_cotizacion` ($100)** | Autorización de Finanzas **sin cotización**: solo el registro de compra menor (`es_registro`, abajo). |
| **$100 a $999.99** (menos de `umbral_cotizacion_simple`) | **1 cotización** completa (precio en todas las partidas). |
| **$1,000 o más** (el umbral es «menor a» estricto: $1,000.00 ya exige tres) | **`cotizaciones_minimas` (3) cotizaciones completas de proveedores distintos**. «Distintos» = el nombre del proveedor comparado sin mayúsculas, sin acentos y sin espacios sobrantes (`Reglas::claveProveedor`). |
| **$1,000 o más con excepción documentada** | Basta **1** cotización (la elegida). Hay tres tipos: `especializado` (producto o servicio especializado / proveedor único), `adjudicacion_directa` (instruida por `ceo` o `dga`) y `urgencia`. La justificación escrita (mínimo 15 caracteres) es obligatoria. |

**Parámetros de `cmp_config`** (se editan desde la app: Directorio → Reglas, solo `admin`; son **18 claves**: las 17 de `m003` + `umbral_sin_cotizacion`; `m205` no agrega claves):

| Clave | Valor de fábrica | Qué hace |
|---|---|---|
| `umbral_cotizacion_simple` | **1000** (antes 2000, «ejemplo por confirmar») | Compras con monto **menor a** este valor: basta 1 cotización. Desde este monto (incluido) se exigen `cotizaciones_minimas`. `m205` lo cambia a 1000 **solo si todavía vale 2000** (no pisa un valor que Finanzas ya haya cambiado). |
| `cotizaciones_minimas` | **3** (en `m204` había quedado en 1) | Cotizaciones completas de proveedores distintos que se exigen desde el umbral. `m205` lo cambia a 3 **solo si todavía vale 1**. |
| `umbral_sin_cotizacion` | **100** (de `m204`) | Una compra con monto **estrictamente menor** (< 100, MXN) no requiere cotización: solo el registro del proveedor y los precios. Sigue requiriendo la autorización de Finanzas. |

(En una instalación nueva los valores pasan por `m003` → 2000 y 3, `m204` → 1 y `m205` → 1000 y 3; el resultado final es el de la tabla.)

**Datos de la excepción (`m205`).** En `cmp_requisiciones`: `excepcion_tipo` (`VARCHAR(30)`, `CHECK` con `especializado`, `adjudicacion_directa`, `urgencia`) y `excepcion_instruida_por` (`VARCHAR(10)`, `CHECK` con `ceo`, `dga`), más un `CHECK` de coherencia: `excepcion_instruida_por` va lleno **si y solo si** el tipo es `adjudicacion_directa`. La justificación sigue en la columna que ya existía, `excepcion_cotizaciones` (`TEXT`).

**Qué hace cumplir el servidor** (antes de `m205` solo lo hacía la pantalla; ahora la pantalla repite los mensajes pero **no** es la barrera):

| Regla | Dónde | Cuándo |
|---|---|---|
| Con monto ≥ `umbral_cotizacion_simple`: al menos `cotizaciones_minimas` cotizaciones **activas, completas** (precio en todas las partidas) de **proveedores distintos**, o excepción válida (tipo del catálogo, justificación ≥ 15 caracteres y, si es adjudicación directa, `ceo`/`dga`). Un registro de compra menor no cuenta como cotización | `Reglas::problemaCotizaciones()` (con `cotizacionesCompletas`, `cotizacionesRequeridas`, `problemaExcepcion`), llamada desde `Reglas::requisitosEstado('en_autorizacion')` | Al pasar a `en_autorizacion` por `PATCH` REST o por la RPC `cmp_cambiar_estado` (ambos pasan por `RequisicionesGuard`) |
| La cotización **elegida** debe traer precio en **todas** las partidas (con precios a medias el monto subestimaría la compra) | `Reglas::problemaCotizaciones()` | Igual |
| La excepción (`excepcion_tipo`, `excepcion_instruida_por`, `excepcion_cotizaciones`) solo se escribe en `recibida` o `en_cotizacion` (tipo y justificación se guardan **juntos** en el mismo `PATCH`) y queda **congelada** desde `en_autorizacion`; si hay que corregirla, la requisición vuelve a cotización | `Guards/RequisicionesGuard.php` (igual que `proveedor_id` y `forma_pago`); solo `admin` y `adquisiciones` por la política de columnas | Cada escritura |

Mensaje de rechazo (contrato): «Para compras de $1,000 o más se requieren 3 cotizaciones de proveedores distintos (hay N). Registra las faltantes o documenta la excepción (producto especializado, adjudicación directa de CEO/DGA o urgencia).» (el umbral y el mínimo salen de `cmp_config`). Si la excepción está incompleta responde el motivo concreto: «Elige el tipo de excepción…», «La adjudicación directa debe indicar quién la instruyó: CEO o DGA.», «La excepción de cotizaciones necesita una justificación escrita de al menos 15 caracteres.».

**Aviso informativo a Dirección.** Cada vez que una compra se envía a autorización **amparada en una excepción** (monto ≥ umbral, menos cotizaciones completas de proveedores distintos que las exigidas y excepción válida), los participantes **activos** con rol `direccion` reciben un correo de tipo `aviso_excepcion_cotizaciones`: asunto «Para tu conocimiento: excepción de cotizaciones en compra de $<monto> · <FOLIO>», **sin token ni botones**, con la leyenda «no requiere tu autorización» (Dirección no autoriza; la decisión sigue siendo de Finanzas). Va **una vez por envío** a autorización (si la requisición regresa a cotización y se vuelve a enviar, se avisa de nuevo). En modo API lo encola el **backend**: `Autorizacion::avisarExcepcionCotizaciones`, llamado desde `cmp_solicitar_autorizacion` junto al aviso de compras mayores a `umbral_direccion`; en modo local lo encola el front. **No** se envía con 3 cotizaciones, con monto menor al umbral, con registro de compra menor ni con una excepción que no hacía falta.

**Registro de compra menor.** Columna nueva `cmp_cotizaciones.es_registro` (`TINYINT(1) NOT NULL DEFAULT 0`, junto a `elegida`). Un registro es una cotización de **una sola línea de proveedor** con `es_registro = 1`: Adquisiciones captura solo el proveedor (del catálogo; normalmente por remisión) y el **precio de cada partida**, sin criterios, sin comparativo y sin justificación de elección. La **app** lo marca como elegido al guardarlo, de modo que el resto del flujo (compuerta del proveedor, autorización, monto autorizado, pago, compra, recepción) funciona exactamente igual; el servidor solo sigue exigiendo que exista una cotización elegida.

**Qué hace cumplir el servidor en la compra menor** (la pantalla repite los mensajes, pero **no** es la barrera):

| Regla | Dónde | Cuándo |
|---|---|---|
| Un solo registro activo por requisición; el registro es **excluyente** con las cotizaciones normales activas (en ambos sentidos: con un registro activo no se agrega una cotización normal, y con cotizaciones normales activas no se agrega un registro). Para cambiar de una a otra se **descarta** (`activo = 0`) la que estorba: nada se borra | `Guards/CotizacionesGuard.php` | Al insertar o actualizar una cotización activa. Antes bloquea la fila de la requisición (`SELECT … FOR UPDATE`) para que dos altas simultáneas no se pisen. Conserva el bloqueo de `BloqueoGuard` (solo se tocan en «recibida» o «en_cotizacion») |
| El monto de la cotización elegida debe ser **menor** a `umbral_sin_cotizacion` | `Reglas::problemaRegistro()` desde `requisitosEstado('en_autorizacion')` | Al cambiar el estado de la requisición a `en_autorizacion` (`PATCH` REST o la RPC `cmp_cambiar_estado`: ambos pasan por `RequisicionesGuard`; `cmp_solicitar_autorizacion` ya exige que la requisición esté en ese estado). El precio se captura **después** de crear la cotización, por eso aquí y no al crearla |
| Precio en **todas** las partidas (con precios a medias el monto subestimaría la compra y se colaría bajo el umbral) | `Reglas::problemaRegistro()` | Igual |
| El monto que cuenta es el **total comparable** (`Montos`, IVA incluido: si la cotización no trae el IVA incluido se suma `iva_pct`), comparado a centavos | `Reglas::problemaRegistro()` con `Dec::cmp` | Igual |
| Quién puede escribir `es_registro` | política de `cmp_cotizaciones` en `config/dga_politicas.php` (solo `admin` y `adquisiciones` insertan y actualizan) | Cada escritura |

Mensajes (contrato; el umbral se formatea con `Reglas::umbralSinCotizacionTexto()`: «$100» si es entero y «$250.50» si no):
- Monto ≥ umbral: «Una compra menor (solo registro) aplica únicamente por debajo de $100; para este monto registra una cotización completa.»
- Faltan precios: «Captura el precio de cada partida en el registro de compra menor.»
- Segundo registro activo, registro junto a cotizaciones completas (o al revés): mensajes de `CotizacionesGuard` («Esta requisición ya tiene un registro de compra menor…», «…ya tiene cotizaciones completas…», «…está registrada como compra menor…»).

**Lo que ve Finanzas.** La RPC pública `cmp_ver_para_aprobar` devuelve `esRegistro` en cada cotización y, en la raíz, `umbralSinCotizacion`, `excepcionCotizaciones` (`{tipo, instruidaPor, justificacion}` o `null`; antes era texto), `cotizacionesCompletas`, `cotizacionesRequeridas` y `umbralCotizacionSimple`. Con la excepción, la leyenda **«Excepción de cotizaciones: Producto o servicio especializado / Adjudicación directa instruida por CEO|DGA / Urgencia — <justificación>»** (`Plantillas::leyendaExcepcionHtml`) sale en la pantalla de Finanzas, la liga pública y el correo; con la compra menor, la liga pública (`AprobarPage`) y la pantalla de autorización muestran la leyenda **«Compra menor (menos de $100): sin cotización, solo registro»** con el umbral real. El correo de autorización lo arma el front (`quasar-app/src/lib/compras/outbox.js`) con la misma leyenda; el correo de respaldo del backend y el aviso a Dirección llevan la leyenda con `Plantillas::leyendaCompraMenorHtml()` (dentro de `resumenAprobacionHtml`). El **seguimiento público del solicitante no muestra nada** de la excepción ni del registro.

**Lo que no cambia:** la autorización (Ángel sin tope; Janeth hasta $10,000; aviso a Dirección solo arriba de $50,000), el catálogo de proveedores y su compuerta (remisión exige solo nombre comercial) y el ruteo del pago.

**Pruebas.** `tests/t34-compras-tres-cotizaciones.mjs` (148 aserciones): valores de fábrica con `migrate` limpio y con `install_completo.sql`, y la migración que no pisa valores ya cambiados; 999.99 pasa con 1 cotización y 1,000.00 no (se rechaza con el mensaje de las tres cotizaciones); proveedores repetidos con distinto formato cuentan como uno; cotizaciones incompletas no cuentan; los tres tipos de excepción (con justificación corta, adjudicación directa sin «instruida por» y `CHECK` de coherencia); excepción editable solo en `recibida`/`en_cotizacion` y solo por `adquisiciones`/`admin`; la RPC pública y el correo de solicitud; el seguimiento del solicitante sin rastro; el aviso a Dirección (una vez por envío, solo roles `direccion` activos, ausente con 3 cotizaciones o bajo $1,000). `tests/t33-compras-compra-menor.mjs` (111 aserciones): valores de fábrica con `migrate` limpio y con `install_completo.sql`; el `UPDATE` de la migración no pisa un mínimo ya cambiado; 99.99 pasa y 100.00 no; IVA sumado; precio en todas las partidas; umbral tomado de `cmp_config`; exclusión mutua; `es_registro` solo para Adquisiciones y `admin`; congelado desde la autorización; la RPC pública trae `esRegistro` y la leyenda del correo usa el umbral real.

### 9.3 Directorio de participantes: quién administra a quién (`cmp_participantes`, sin migración nueva)

Decisión de Desarrollo Organizacional: los **líderes de área no tienen cuenta**; son fichas del Directorio (nombre, correo, área, sucursal, puesto y roles de proceso) que eligen su nombre en la liga pública `/compras/nueva` (RPC `cmp_directorio_publico`: participantes **activos** con rol `solicitante`, sin correos). Hay que distinguir dos clases de «usuarios»: (a) **participantes del Directorio**, que se administran **en la aplicación** (Directorio) con lo de abajo, y (b) **cuentas con acceso** (`profiles`), que se administran **solo con `php artisan dga:usuario`** (la API a un `admin` solo le deja editar `display_name` y `participante_id`; §7).

**Matriz de permisos de `cmp_participantes`** (política en `config/dga_politicas.php` + `Guards/ParticipantesGuard.php`; la barrera es la API: el único trigger de esta tabla en MySQL es `trg_bd_cmp_participantes`, que registra un intento de borrado; el `cmp_participantes_guard` del Postgres original se portó a este guard):

| Rol de la cuenta | Leer | Alta, edición y baja/reactivación de **solicitantes** (roles exactamente `["solicitante"]`) | Otros perfiles no críticos (`infraestructura`, `mantenimiento`, `talento`, `auditor`) | Roles críticos (`finanzas`, `tesoreria`, `cuentas_por_pagar`, `direccion`, `ceo`, `comprador`) y `tope_aprobacion` |
|---|---|---|---|---|
| `admin` | sí | sí | sí | **sí** (solo él) |
| `talento`, `capturista` | sí | sí | sí | no (400 «Los roles de aprobación, tesorería, cuentas por pagar, dirección y compras solo los administra Dirección.» / «El tope de aprobación solo lo asigna Dirección.») |
| `adquisiciones` | sí | **sí** (nuevo) | no (400) | no (400) |
| `mantenimiento` (Fase 1) | sí | **sí** (y también **colaboradores**: filas con roles `[]`) | no (400 «Mantenimiento solo administra a colaboradores y solicitantes (sin otros roles de proceso); los demás perfiles los administra Dirección, Talento o Soporte.») | no (400, mismo mensaje) |
| `finanzas`, `tesoreria`, `cuentas_por_pagar` | sí | no (403) | no (403) | no (403) |
| `solicitante` y anónimo | no (el anónimo solo ve nombre, área y sucursal de los solicitantes activos por la RPC pública) | no | no | no |

- **La política** (`insert` y `update`: `admin`, `talento`, `capturista`, `adquisiciones` y, desde la Fase 1 «solo inventario», `mantenimiento`; `select`: los ocho roles con acceso a Compras; **sin `delete`**, una baja es `activo = 0` con `motivo_baja`). Antes `adquisiciones` solo leía y `mantenimiento` tampoco escribía. El Directorio **no se apaga** con el módulo de Compras (§9.4).
- **Mantenimiento = colaboradores.** `ParticipantesGuard::soloColaborador`: para `mantenimiento` los roles **nuevos y los viejos** de la fila deben ser `[]` o exactamente `["solicitante"]`; si no, HTTP 400 con `MSG_MANTENIMIENTO_SOLO_COLABORADORES`. Sirve para dar de alta y mantener a las personas a quienes se les asignan equipos. Mismo patrón que Adquisiciones; el front lo espeja en `canManageParticipante`, `rolesAsignables` y `canAssignRoles` (`access.js`).
- **El guard** decide *qué filas*: para `adquisiciones`, los roles **nuevos y los viejos** de la fila deben ser exactamente `["solicitante"]` (ni otros roles, ni arreglo vacío, ni `solicitante` junto con otro); si no, **HTTP 400**: «Adquisiciones solo administra a los solicitantes (líderes de área); los demás perfiles los administra Dirección, Talento o Soporte.» Nombre, correo, área, ubicación, puesto y `activo` sí los cambia. Después aplica las reservas de siempre (roles críticos y tope solo `admin`). Los procesos sin sesión de usuario (consola, cron) no tienen restricción.
- **Front** (`quasar-app/src/lib/access.js`): `canManageDirectorio` (entra a las acciones), `canManageParticipante(rol, persona)` (qué personas puede tocar cada rol), `rolesAsignables(rol, todos)` y `canAssignRoles`; `DirectorioTab.vue`, `ParticipanteModal.vue` e `ImportarCsvModal.vue` (`clasificarFilaCsv`, en `directorioUtils.js`). Quien no puede administrar a una persona la ve en solo lectura, con la explicación; en el CSV, la fila con otro rol no se importa y dice por qué (el resto sí).
- **Bitácora:** cada alta, cambio y baja queda en `inv_bitacora` con quién lo hizo (nombre e id de usuario) y el antes y después.
- **Correos de los líderes:** que exista el participante no basta para que reciba avisos: el emisor solo envía a lo que cubra `cmp_config.correo_dominios_permitidos` (una dirección exacta si lleva «@» en medio; todo un dominio con `dominio.mx` o `@dominio.mx`, **sin subdominios**: `Emisor::permitido`). Esa lista **no se edita desde la pantalla**: la edita Desarrollo por SQL o por la API como `admin` (`DEPLOY_HOSTINGER.md` §16.4).
- **Pruebas.** `tests/t35-participantes-adquisiciones.mjs` (96 aserciones): Adquisiciones da de alta, edita (nombre, correo, área, ubicación, puesto), da de baja y reactiva a solicitantes; **no** puede tocar a quien tenga otro rol (infraestructura, mantenimiento, talento, auditor, finanzas, comprador), ni agregar o quitar roles, ni el tope; el correo duplicado sigue dando 409; los demás roles siguen igual (403/401) y `admin`, `talento` y `capturista` conservan lo que podían.

### 9.4 Interruptor de módulos: Compras apagable (Fase 1 «solo inventario»)

Decisión de Desarrollo Organizacional: la plataforma arranca como administrador de inventarios y Compras Indirectas queda **construido pero apagado** (Finanzas conserva su Apps Script; no hay conexión con él). No se borró nada de Compras.

- **Dónde vive:** `.env` `DGA_MODULO_COMPRAS` (booleano, **por omisión `true`**: una instalación existente no cambia) → `config/dga.php`, clave `modulos.compras` (`activo`, `mensaje`, `tablas_escritura`, `rpc_prefijos`, `rpc_extra`, `rpc_permitidas`) → clase `Dga\Modulos` (reglas) y middleware `App\Http\Middleware\ModuloCompras` (compuerta central sobre `rest/*` y `rpc/*`, **antes** del controlador y sin tocar la base). **La lista de lo bloqueado vive solo en `config/dga.php`.**
- **Con `false`:** HTTP **503**, `code: "modulo_inactivo"`, mensaje «El módulo de Compras Indirectas no está activo en esta instalación.» a (1) toda RPC cuyo nombre empiece por `cmp_` (hoy `cmp_crear_requisicion`, `cmp_formulario_publico`, `cmp_directorio_publico`, `cmp_consultar_requisicion`, `cmp_ver_para_aprobar`, `cmp_aprobar_por_token`, `cmp_confirmar_recibido`, `cmp_cambiar_estado`, `cmp_solicitar_autorizacion`; una `cmp_*` futura queda bloqueada sola) y (2) las **escrituras POST/PATCH** a las 10 tablas del proceso: `cmp_requisiciones`, `cmp_partidas`, `cmp_cotizaciones`, `cmp_cotizacion_items`, `cmp_aprobaciones`, `cmp_dinero`, `cmp_compras`, `cmp_recepciones`, `cmp_tokens`, `cmp_proveedores`. Una `cmp_*` que no existe sigue dando 404 y el `DELETE` sigue dando 405 (nada se borra).
- **No se bloquea** (sigue igual): las **lecturas** REST, `cmp_participantes` (Directorio), `cmp_config`, `cmp_notificaciones`, el emisor de correos y las alertas (`dga:enviar-correos`, alerta de borrado a Dirección, aviso de baja con equipos no devueltos), todo `inv_*`, la autenticación y el storage. Por eso el aviso de baja y la alerta de borrado funcionan con Compras apagado.
- **`GET /api/salud`** (público, sin sesión) devuelve `{"ok":true,"modulos":{"compras":true|false}}` y nada más (nada sensible). El front lo lee al arrancar (`quasar-app/src/lib/modulos.js`) y oculta menús, tarjetas, KPIs y alertas de Compras; las rutas `/compras*` y `/proveedores` llevan a la página «Este módulo no está activo». El servidor es la barrera; la pantalla solo evita mostrar lo que ya no sirve.
- **Encender de nuevo:** `DGA_MODULO_COMPRAS=true` y `php artisan config:clear`; **sin migración** y sin recompilar la app (esta lee `/api/salud`). `php artisan dga:diagnostico` informa «ACTIVO» o «APAGADO» y, apagado, omite las revisiones de Finanzas y Cuentas por pagar.
- **Costo de apagarlo:** la trazabilidad solicitud → cotización → autorización → pago → recepción no queda en la plataforma. Dirección debe hablarlo con Finanzas (Janeth) y con Dirección (Ricardo) antes de decidir.
- **Pruebas:** `tests/t38-modulo-compras-apagado.mjs` (con el módulo apagado y encendido en dos instalaciones de prueba; el apagado se fuerza con `DGA_CONFIG_OVERRIDE`).

### 9.5 Árbol de ubicaciones y responsable ligado al Directorio (migraciones `m103` y `m104`)

**Árbol (`inv_ubicaciones`, `m103` + `UbicacionesGuard`).** Antes era una lista plana (`sucursal | cedis | oficina`). Ahora cada fila puede tener `padre_id` (FK a sí misma, `RESTRICT`), más `codigo`, `notas`, `orden`, `motivo_baja`, `created_at` y `updated_at`. Las 29 ubicaciones que ya existían quedan como **raíces** (`padre_id` NULL): nada se mueve ni se borra solo. El `CHECK` de `tipo` admite `sucursal`, `cedis`, `oficina` (**sitios, solo raíces**) y `piso`, `area`, `bodega`, `sala`, `anaquel`, `otro` (**solo hijos**). Reglas que aplica el servidor (mensajes en español; son contrato con el front):

- raíz ⇒ tipo de sitio; hijo ⇒ tipo de hijo; `lat`/`lng` solo en raíces;
- **profundidad máxima 6** niveles (al mover cuenta también el subárbol completo);
- **sin ciclos**: no se puede mover una ubicación dentro de sí misma ni de sus descendientes;
- **nombre único entre hermanos**, activos **o dados de baja**, sin distinguir mayúsculas, acentos ni espacios (`Nombres::clave`);
- una ubicación activa no puede estar dentro de una dada de baja; reactivar solo con el padre activo (y se limpia `motivo_baja`);
- **baja** (`activo = 0`): exige `motivo_baja` y que no queden **hijos activos**, **equipos** (estado distinto de `baja`), **material con existencia** ni **auditorías en curso** en el nodo o en su subárbol (el mensaje dice cuántos);
- escriben `admin`, `capturista` y `mantenimiento` (`config/dga_politicas.php`); leen todos, incluido el anónimo (el formulario público de solicitudes elige sucursal). El `DELETE` da 405 con bitácora y alerta, como todo.
- **Ruta completa:** `Domain/Inventario/RutaUbicacion::de()` arma «Sucursal › Piso 2 › Bodega». La RPC pública del QR (`verificar_equipo`, `verificar_material`) devuelve además `ubicacion_ruta` (y sigue sin costos, facturas ni proveedor); la auditoría pública muestra la ruta de su ubicación.
- **Front:** página «Ubicaciones» (árbol con contadores, alta de hijo, edición, mover, baja y reactivación con motivo, búsqueda) y selector de ubicación con ruta completa en todos los formularios y filtros; filtrar por un nodo incluye a sus descendientes (`src/lib/inventario/ubicaciones.js`, `gestionUbicaciones.js`, `analisisUbicaciones.js`).

**Responsable ligado al Directorio (`m104` + `EquiposResponsableGuard`, `ResponsivasResponsableGuard`).** `inv_equipos.responsable_id` e `inv_responsivas.responsable_id` son FK a `cmp_participantes.id` (`RESTRICT`). `usuario_asignado` (equipos) y `responsable` (responsivas) **se conservan como el nombre mostrado**: copia del nombre al asignar o devolver. Reglas: si hay `responsable_id`, la persona **existe y está activa** (se revisa al asignar o cambiar de responsable; editar las notas de un equipo cuyo responsable ya se dio de baja no se bloquea); al asignar se sincronizan `usuario_asignado` y, si viene vacío, `puesto`, con los del Directorio; `estado = 'asignado'` exige `responsable_id` **o** el texto legado (los registros anteriores con solo texto siguen válidos hasta que se vinculen: panel «Equipos sin persona vinculada»); un equipo `disponible` no tiene responsable (la devolución lo deja nulo).

### 9.6 Baja de personal, cargos por pérdida y aviso (migraciones `m104` y `m105`)

**Candado (`ParticipantesBajaGuard`, sobre `cmp_participantes`).** Al pasar una persona de `activo = 1` a `0`, si existen equipos con `responsable_id = <id>` y estado distinto de `baja` y `disponible` (asignados, en reparación o dañados) el servidor responde HTTP 400: «No se puede dar de baja a <nombre>: tiene N equipo(s) asignado(s) sin devolución ni cargo registrado (<lista corta>). Registra la devolución o el cargo por pérdida primero.» **Sin excepciones para ningún rol con sesión (incluido `admin`)**; los procesos sin sesión (consola, cron) están exentos. Quien no tiene equipos se da de baja como siempre. Los equipos que solo tienen el nombre como texto (legado, sin `responsable_id`) **no bloquean**: para eso existe el panel de vinculación, y la pantalla avisa cuando el nombre coincide. `php artisan dga:usuario desactivar` **solo advierte** si la cuenta está ligada a una persona con equipos pendientes.

**Flujo en pantalla (Directorio → Desactivar → «Baja de personal»).** Por cada equipo de la persona, el **custodio** elige: **Devuelto** (responsiva tipo `devolucion`, el equipo pasa a `disponible` —o a `danado` si regresa dañado— en una ubicación del árbol —obligatoria—, con estado físico y foto opcional; `responsable_id` queda nulo) o **No devuelto** (baja por pérdida con cargo; el equipo pasa a `baja` con motivo «No devuelto al causar baja el responsable»). Quién ejecuta cada paso, por la política y por `access.js`: `admin`, `capturista` (equipos de TI) y `mantenimiento` (los suyos) marcan Devuelto/No devuelto (`canResolverEquipoBaja`); **`talento` es solo lectura en inventario**: no marca equipos, ve los pendientes, gestiona el estado de cobro y confirma la baja de la persona cuando todo está resuelto.

**Cargos (`inv_cargos_perdida`, `m105` + `CargosPerdidaGuard`).** Columnas nuevas: `participante_id` (FK a `cmp_participantes`, NULL en los cargos anteriores), `estado_cobro` (`pendiente` por omisión; `pendiente | descontado_finiquito | pagado | condonado | recuperado`), `fecha_resolucion`, `resuelto_por`, `motivo_resolucion`. Reglas del servidor:

- `valor_calculado` (depreciación) **no se edita** después de creado;
- `valor_cobrado` lo cambian solo `admin` y `talento` (la bitácora guarda antes y después);
- `estado_cobro` lo cambian solo `talento` y `admin`; `condonado` y `recuperado` exigen `motivo_resolucion`; el servidor fija `fecha_resolucion` y `resuelto_por` (no los manda el cliente); **volver a `pendiente` (reabrir) es solo de `admin`**; quien registra el cargo (`capturista`, `mantenimiento`) siempre lo crea `pendiente`;
- `participante_id` debe existir, no cambia una vez puesto y, si el equipo ya tiene responsable ligado, debe ser el mismo;
- `config/dga_politicas.php`: `insert` para `admin`, `capturista` y `mantenimiento` (estos dos solo sobre equipos de su dominio); `update` para `admin` y para `talento` limitado a las columnas `valor_cobrado`, `estado_cobro`, `fecha_resolucion`, `resuelto_por` y `motivo_resolucion`;
- nada se borra (DELETE 405 con bitácora y alerta a Dirección).

**Aviso por correo.** Al insertar el **primer cargo de una baja** (con `participante_id`), `CargosPerdidaGuard::avisar` encola **un** correo informativo `aviso_baja_equipos_no_devueltos` (`Plantillas::avisoBajaEquiposHtml`) por destinatario: los participantes **activos** con rol `talento` o `direccion` y correo (una vez por dirección aunque tengan los dos roles). Lleva nombre, puesto, equipos con serie, valor calculado y quién lo registró; **sin ligas, botones ni datos bancarios**. «La misma baja» = los cargos posteriores a la última baja de la persona; si se reactiva y vuelve a dejar equipos sin devolver, es otra baja y avisa otra vez. Pasa por `Outbox` y por la lista `correo_dominios_permitidos`. **No depende del módulo de Compras** (§9.4). Se **mantiene intacto** el aviso `alerta_seguridad` a Dirección por intentos de borrado. `php artisan dga:diagnostico` cuenta los destinatarios posibles.

**Configuración (`cmp_config`, `m105`; ahora 20 claves).** `inv_responsiva_clausula`: texto de compromiso de devolución que imprime la responsiva; lo edita `admin` (pestaña «Reglas de inventario»). **Es un TEXTO PROPUESTO: validar con Legal/RH.** `inv_dias_adeudo_alerta` = 15: días tras los que una baja con adeudo sin resolver aparece como alerta en el Inicio de Talento y Dirección.

**Panel y documento (front).** Directorio → «Bajas con adeudo» (por persona: equipos no devueltos, valor calculado y cobrado, estado de cobro y totales; exportable a Excel) y el documento imprimible «Relación de equipos no devueltos y valor calculado», con firmas de RH/Talento y Dirección y el pie: el descuento o cobro **debe validarlo Recursos Humanos/Legal** conforme a la ley aplicable (p. ej. Ley Federal del Trabajo, art. 110) y al convenio firmado; **no es asesoría legal**. El cálculo del valor por depreciación lo hace el front (`src/lib/inventario/depreciacion.js`); el servidor solo lo guarda y lo congela.

**Pruebas.** `tests/t36-inventario-ubicaciones-arbol.mjs` (árbol), `tests/t37-inventario-responsable-baja-personal.mjs` (responsable, candado, cargos, aviso, Mantenimiento en el Directorio) y `tests/t38-modulo-compras-apagado.mjs` (interruptor).

## 10. Bitácora, «nada se borra» y tablas de solo inserción

- **Bitácora** (`inv_bitacora`): `Writer` registra cada INSERT/UPDATE con `antes`/`después` (sin campos que contengan `token|secret|password|hash`; un
  UPDATE sin cambios reales no se registra; las imágenes en línea de más de 1,000 caracteres se anotan como `[archivo en línea omitido…]`). No se
  registran `inv_bitacora`, `cmp_notificaciones`, `cmp_emisor_*`, `inv_intentos_borrado_log`, `auth_*` ni `migrations`; en `profiles` solo los UPDATE.
  `DGA_BITACORA_EN_PHP=false` solo si se instalaran triggers de bitácora en la base (no se usan ambos). `Audit::escribir()` para eventos propios
  (así registra `dga:usuario` las altas y cambios de cuentas: `USUARIO_CREADO`, `USUARIO_ROL`, etc.).
- **API**: `DELETE`/`PUT` → 405 `42501` «No se permite borrar registros…». Con sesión se registra `intento_borrado` y se encola **un** correo
  `alerta_seguridad` por usuario+tabla dentro de `cmp_config.alerta_borrado_ventana_minutos` (5 min) a cada participante **activo** con rol `direccion`.
  Sin sesión → 401 y **no** se registra (evita inundar a Dirección). Igual para archivos (`storage.objects`).
- **Base de datos** (`m004_triggers.sql` + `m201_compras_triggers.sql` + `m203_compras_proveedores_triggers.sql` = **50 triggers**: 36 + 4 + 9 + 1, opcionales): `BEFORE DELETE` en las 37 tablas de datos, `BEFORE UPDATE`
  en `cmp_aprobaciones, cmp_dinero, cmp_historial, inv_bitacora` (solo inserción) y 9 reglas de Compras. `SIGNAL 45001` (borrado, HTTP 403) / `45002`
  (inmutable, HTTP 400). **Truco MyISAM**: el trigger inserta en `inv_intentos_borrado_log` (MyISAM, no transaccional) *antes* del `SIGNAL`; el registro
  sobrevive al `ROLLBACK`. `php artisan dga:intentos-borrado` (planificador, cada 5 min) lo pasa a bitácora y avisa a Dirección. Sin MyISAM: `ENGINE=Aria TRANSACTIONAL=0`.
- **TRUNCATE** no tiene trigger en MySQL: use para la web un usuario de BD **sin DROP ni DELETE** (ver `SEGURIDAD.md`).
- Tablas nuevas: añada su `trg_bd_<tabla>` en su propio `mNNN_*_triggers.sql` (ver la guía de desarrollo); la bitácora PHP las cubre sola.

## 11. Correos (cola `cmp_notificaciones`)

Las reglas **encolan** (`Correo\Outbox::encolar`, o `Correo\Notificador::rol` para todos los participantes activos de un rol); no envían nada en la
petición HTTP. Un comando de consola (cron cada minuto vía `schedule:run`) envía las filas `pendiente`. Estados: `pendiente|enviando|enviado|error|simulado`.
Los correos de tipo `autorizacion*` llevan ligas de un solo uso: no se copian a `copias_respaldo` ni los lee la API (ni `admin`). Las plantillas HTML están
en `Correo/Plantillas.php` y los asuntos/cuerpos de cada evento en `Servicios/*.php`. Las reglas de envío (dominios permitidos, límite diario, antigüedad,
reintentos) viven en `cmp_config`; **vacío `correo_dominios_permitidos` = el sistema no envía a nadie** (a propósito). La cola, el emisor y los avisos de baja con equipos no devueltos y de intento de borrado **siguen funcionando con Compras apagado** (§9.4, §9.6).

**Envío** (`php artisan dga:enviar-correos`, lo corre el planificador cada minuto con `--con-intentos-borrado`):
`Console/Commands/DgaEnviarCorreos` → `Domain/Compras/Correo/Emisor` (reglas de la cola: reclamo atómico `pendiente → enviando`, dominios permitidos, límite diario en
zona `America/Mexico_City`, antigüedad máxima, reintentos con retroceso exponencial, correos atascados, bloqueo `GET_LOCK` para no correr dos emisores) →
`Domain/Compras/Correo/Transporte` (puente con el **correo estándar de Laravel**: `Illuminate\Mail` / Symfony Mailer; validación de cabeceras, TLS obligatorio fuera de
localhost, clasificación de errores). La conexión se configura con `MAIL_*` en `.env` (`config/mail.php`) y las reglas del emisor con `DGA_SMTP_*` (`config/dga.php`). Si
el servidor de correo no está disponible o está mal configurado, la corrida termina con código 2 y los correos **no se pierden** (se reintentan).

## 12. Límite de tasa y anti abuso (`Dga\Http\RateLimit`)

Solo para quien **no** tiene sesión. Tabla `auth_limite_tasa` (ventana fija; clave = sha256(grupo|ventana|IP), IPv6 por /64; sin IP en claro). Se cuenta
**antes** de la transacción (los rechazos cuentan). Pasado el tope: `429` + `Retry-After`.

| Qué | Por IP (de fábrica) |
|---|---|
| RPC pública sin regla propia | 300 / 60 s |
| `cmp_crear_requisicion` | 30 / 10 min por IP **y** 300 / h entre todas las IP |
| `cmp_aprobar_por_token`, `cmp_confirmar_recibido`, `auditoria_publica_enviar`, `trasladar_material` | 60 / 10 min |
| `auditoria_publica_marcar` | 1200 / 10 min |
| Lecturas anónimas de REST y de archivos | 600 / 60 s |

Ajustable con `DGA_TASA_*` (`DGA_TASA_ACTIVO`, `DGA_TASA_POR_DEFECTO`, `DGA_TASA_POR_RPC`, `DGA_TASA_GLOBAL`, `DGA_TASA_REST_ANON`; pares `máximo,ventana_seg`). Es adicional
al tope de negocio de 10 requisiciones / 10 min por solicitante. Textos largos: las columnas de URL/archivo son `MEDIUMTEXT` (`m102`); `limites.max_cuerpo` (2 MB)
cubre la foto del conteo público (≤ 600,000 caracteres); una requisición con muchas fotos choca con la regla de negocio de 1.5 MB de JSON
(«La solicitud es demasiado grande.»): si hace falta más, suba ambos topes a la vez.

## 13. Migraciones

Laravel lleva el control en su tabla `migrations`. Hay **15 clases** en `database/migrations/` (`AAAA_MM_DD_HHMMSS_mNNN_descripcion.php`; **Laravel las aplica por el nombre del archivo, no por el número `mNNN`**: `m103`, `m104` y `m105` llevan los números `…000013` a `…000015` y por eso corren **después de `m205`**), cada una ejecuta
**un archivo SQL** de `database/sql/` con `Dga\Support\MigracionSql` (divisor de sentencias propio que soporta `DELIMITER`):

| Archivo SQL | Qué es |
|---|---|
| `m001_esquema.sql` | 36 tablas de negocio, índices y restricciones |
| `m002_auth_y_soporte.sql` | `auth_intentos`, `auth_revocados`, `inv_intentos_borrado_log` (MyISAM) |
| `m003_semillas.sql` | 29 ubicaciones, 18 familias, 8 categorías, 118 productos, 17 claves de `cmp_config` (con `m204` pasan a 18 y con `m105` a **20**), 1 `cmp_emisor_control` |
| `m004_triggers.sql` | 40 triggers (nada se borra; solo inserción) — **opcional** |
| `m005_limite_tasa.sql` | `auth_limite_tasa` |
| `m101_inventario_auditoria_foto.sql`, `m102_texto_largo.sql` | columnas de URL/foto a `MEDIUMTEXT` |
| `m201_compras_triggers.sql` | 9 triggers de reglas de Compras — **opcional** |
| `m202_compras_proveedores.sql` | tabla `cmp_proveedores`, `cmp_requisiciones.proveedor_id`, forma de pago `tarjeta`, `cmp_dinero.referencia` y tipo `pago_tarjeta`, rol `cuentas_por_pagar` (`profiles.role` y roles de `cmp_participantes`) |
| `m203_compras_proveedores_triggers.sql` | 1 trigger (`trg_bd_cmp_proveedores`: no se borra un proveedor) — **opcional** |
| `m204_compras_compra_menor.sql` | columna `cmp_cotizaciones.es_registro` (`ALTER`), `cotizaciones_minimas` → 1 **solo si aún vale 3** (superado por `m205`), descripciones acordes y el parámetro nuevo `umbral_sin_cotizacion` = 100 (`INSERT … ON DUPLICATE KEY`, idempotente). El `ALTER` no es re-ejecutable: lo controla la tabla `migrations` (por eso un instalador no se reimporta sobre una base ya instalada: se actualiza con `php artisan migrate`) |
| `m205_compras_tres_cotizaciones.sql` | columnas `cmp_requisiciones.excepcion_tipo` y `excepcion_instruida_por` (`ALTER`, con `CHECK` y coherencia), `cotizaciones_minimas` 1 → 3 **solo si aún vale 1**, `umbral_cotizacion_simple` 2000 → 1000 **solo si aún vale 2000** y descripciones nuevas (sin «ejemplo por confirmar»). Los `ALTER` no son re-ejecutables; los `UPDATE` sí |
| `m103_inv_ubicaciones_arbol.sql` | **Fase 1.** `inv_ubicaciones`: `padre_id` (FK a sí misma, sin `CASCADE`), `codigo`, `notas`, `orden`, `motivo_baja`, `created_at`/`updated_at` (las filas existentes reciben una fecha fija para que la migración sea reproducible) y el `CHECK` de `tipo` ampliado a los nueve tipos. Las 29 ubicaciones quedan como raíces. Los `ALTER` no son re-ejecutables |
| `m104_inv_responsable_directorio.sql` | **Fase 1.** `inv_equipos.responsable_id` e `inv_responsivas.responsable_id` (FK a `cmp_participantes`, sin `CASCADE`) con sus índices. Los equipos y responsivas existentes quedan con `responsable_id` NULL (solo texto: legado). Los `ALTER` no son re-ejecutables |
| `m105_inv_cargos_perdida_cobro.sql` | **Fase 1.** `inv_cargos_perdida`: `participante_id` (FK), `estado_cobro` (default `pendiente`, con `CHECK`), `fecha_resolucion`, `resuelto_por`, `motivo_resolucion`; y dos claves de `cmp_config` (`inv_responsiva_clausula`, `inv_dias_adeudo_alerta`; el `INSERT … ON DUPLICATE KEY` sí es re-ejecutable). Los `ALTER` no son re-ejecutables |

- Los archivos `*_triggers.sql` son **opcionales**: `MigracionSql::aplicarTriggers` prueba si se pueden crear triggers; si el servidor no lo permite (error
  1419/1227 típico de hosting compartido) lo **avisa y continúa**; esas tres migraciones (`m004`, `m201`, `m203`) **quedan registradas como aplicadas** en `migrations` (son 15 filas aunque no haya triggers),
  por eso se instalan después con `php artisan dga:triggers` (`--estado` muestra cuáles faltan), no con otro `migrate`.
  `DGA_TRIGGERS_INSTALAR=false` los omite a propósito.
- **Sin reversa**: `down()` lanza una excepción (`MigracionSql::sinReversa`). `migrate:fresh`, `migrate:refresh`, `migrate:reset`, `migrate:rollback` y
  `db:wipe` están **bloqueados** (`DB::prohibitDestructiveCommands(true)` en `DgaServiceProvider::boot`).
- **No edite migraciones ya aplicadas**: agregue una nueva. Tras cada cambio de migraciones corra `php artisan dga:generar-instalador` (regenera los tres
  `database/install_*.sql`; son deterministas: dos corridas dan archivos idénticos). Los instaladores registran lo aplicado en `migrations`, así `artisan migrate`
  posterior responde «Nothing to migrate».
- SQL del subconjunto común MySQL 8 / MariaDB 10.6: `CREATE TABLE IF NOT EXISTS`, sin `->`/`->>` (use `JSON_UNQUOTE(JSON_EXTRACT())`), `DEFAULT ('[]')` para JSON,
  índices parciales → columna generada.
- **Caché del esquema**: `Dga\Schema\Schema` guarda la estructura de la base en `storage/framework/cache/dga/schema-<base>.json` durante `DGA_SCHEMA_CACHE_TTL`
  (600 s). `MigracionSql` la invalida al terminar; una migración que use el *Schema Builder* de Laravel **no** lo hace (ver la guía de desarrollo). `cache:clear` de
  Laravel no la toca.

## 14. Comandos de consola (`php artisan list dga`)

| Comando | Para qué |
|---|---|
| `dga:usuario crear\|rol\|password\|desactivar\|activar\|ligar-participante\|listar` | Alta y administración de cuentas (contraseña 10–72 caracteres: `--generar`, `--password-env=VAR`, `--password-stdin` o interactiva; nunca por argumento). `desactivar` **solo advierte** (no bloquea) si la cuenta está ligada a una persona con equipos sin devolver |
| `dga:diagnostico [--smtp]` | Revisa PHP, extensiones, `.env`, carpetas, base, migraciones, triggers, cuentas, rutas, planificador y SMTP, e informa si el módulo de Compras está ACTIVO o APAGADO y cuántos destinatarios tiene el aviso de baja con equipos no devueltos (solo lectura; código de salida 1 si hay `[FALLO]`) |
| `dga:triggers [--estado]` | Instala/reinstala los 50 triggers (idempotente) o muestra cuáles faltan |
| `dga:intentos-borrado` | Pasa a bitácora y avisa a Dirección los intentos detectados por los triggers |
| `dga:generar-instalador` | Regenera `database/install_*.sql` |
| `schedule:run` | El único cron del servidor (cada minuto); qué corre y cuándo está en `routes/console.php` (`php artisan schedule:list`) |
| `dga:enviar-correos [--dry-run] [--solo-id=ID] [--limite=N] [--con-intentos-borrado] [-v]` | Envía la cola `cmp_notificaciones` con el correo de Laravel (lo corre el planificador cada minuto; sin trabajo no imprime nada; código 0 normal · 1 error inesperado · 2 SMTP no disponible/mal configurado) |

## 15. Pruebas

Pruebas de aceptación en Node, **sin dependencias**, en `tests/` (31 archivos `t01…t38`; la cifra de la última corrida completa está en `../LEEME_PRIMERO.md`, «Estado de las pruebas»; `t36` árbol de ubicaciones, `t37` responsable y baja de personal, `t38` interruptor de Compras: migraciones, auth, permisos, REST, borrado, storage, RPC y guards,
límite de tasa, textos largos, Inventario, Compras —incluidos el catálogo de proveedores y el ruteo de pagos, `t29`, la compra menor, `t33`, y las tres cotizaciones por monto con su excepción y el aviso a Dirección, `t34`—, correo y seguridad). La prueba diferencial `t27` compara la RPC `cmp_ver_para_aprobar` con el Postgres original; como `esRegistro`, `umbralSinCotizacion`, `cotizacionesCompletas`, `cotizacionesRequeridas` y `umbralCotizacionSimple` **no existen en Postgres** (y `excepcionCotizaciones` pasó de texto a objeto), `t27` los quita de la respuesta antes de comparar (los verifican `t33` y `t34`). Detalle de cómo correrlas y escribir nuevas: `GUIA_PARA_DESARROLLO.md`.
`node tests/run-all.mjs [filtro]`. El harness (`tests/lib/harness.mjs`) crea la base `dga_t_<nombre>`, corre `php artisan migrate --force`, crea un usuario por
rol con `dga:usuario`, arranca `php -S` en un puerto libre y limpia al terminar. La configuración de cada prueba entra por variables de entorno y por
`DGA_CONFIG_OVERRIDE` (archivo PHP que se mezcla en profundidad sobre `config('dga')`; solo para pruebas).
