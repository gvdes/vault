# Plataforma DGA — backend Laravel 13

API de la **Plataforma DGA** (Inventarios para TI y Mantenimiento + Compras Indirectas) de Grupo Vizcarra. **Laravel 13.39 · PHP 8.3 · MySQL 8 / MariaDB 10.6.**
Es la envoltura Laravel del **motor de reglas** `app/Dga/` (REST estilo PostgREST sobre MySQL, RPC, Storage, autenticación JWT, motor de permisos declarativo,
guards de negocio y bitácora inmutable). El frontend (`../quasar-app`, Vue 3 + Quasar en **JavaScript**) habla con `/api`.

> **¿Por qué Laravel 13 y no 11?** Laravel 11 ya no recibe soporte y tiene avisos de seguridad abiertos; Laravel 13 pide PHP 8.3 (el servidor de destino ya lo tiene).
> Las reglas de negocio y el contrato HTTP son los mismos que los del backend PHP original (`../backend-php/`, que queda solo como referencia): por eso el front no cambia.

## Qué leer según lo que va a hacer

| Si va a… | Lea |
|---|---|
| **Instalar** en Hostinger (paso a paso, con casillas) | [`DEPLOY_HOSTINGER.md`](DEPLOY_HOSTINGER.md) |
| **Hacer cambios** (columnas, tablas, permisos, reglas, RPC, correos, pruebas) | [`GUIA_PARA_DESARROLLO.md`](GUIA_PARA_DESARROLLO.md) |
| Entender el **diseño** (contrato HTTP, motor, guards, bitácora, migraciones) | [`ARQUITECTURA.md`](ARQUITECTURA.md) |
| Saber **qué está protegido** y qué no (H6, triggers, TRUNCATE…) | [`SEGURIDAD.md`](SEGURIDAD.md) |
| El orden de trabajo general y las reglas de negocio | [`../LEEME_PRIMERO.md`](../LEEME_PRIMERO.md) |

## Requisitos

- **PHP 8.3** (obligatorio) con `pdo_mysql, mbstring, json, ctype, fileinfo, openssl, hash, tokenizer, filter`.
- **MySQL 8.0** (probado en 8.0.44) o MariaDB 10.6 (no probado).
- Composer (o un `vendor/` precompilado) para instalar las librerías.
- Hosting: cron cada minuto, buzón de correo SMTP, HTTPS.
- Pruebas (solo desarrollo): Node 18+, cliente `mysql` y un MySQL de pruebas.

## Puesta en marcha (desarrollo)

```bash
composer install
cp .env.example .env            # complete DB_*, DGA_JWT_SECRET (64+ caracteres aleatorios) y deje DGA_ENTORNO=desarrollo
php artisan key:generate
php artisan migrate --force     # esquema + semillas + triggers (si el hosting no permite triggers avisa y sigue)
php artisan dga:usuario crear admin --nombre="Administrador" --rol=admin --generar
php artisan dga:diagnostico     # revisa PHP, .env, carpetas, base, migraciones, triggers, rutas, cron y (con --smtp) el correo
php -S 127.0.0.1:8000 -t public public/index.php      # la API queda en http://127.0.0.1:8000/api/salud
```

## Comandos propios (`php artisan list dga`)

| Comando | Para qué |
|---|---|
| `dga:usuario crear\|rol\|password\|desactivar\|activar\|ligar-participante\|listar` | Las cuentas las crea Desarrollo (no hay registro público). Contraseña de 10 a 72 caracteres con `--generar`, `--password-env=VAR`, `--password-stdin` o interactiva; nunca por argumento |
| `dga:diagnostico [--smtp]` | Revisión de la instalación (solo lectura). Avisa, entre otras cosas, si falta la cuenta o el participante del rol `cuentas_por_pagar` |
| `dga:triggers [--estado]` | Instala/reinstala los 50 triggers opcionales de la base (idempotente) o muestra cuáles faltan |
| `dga:enviar-correos [--dry-run] [--solo-id=ID] [-v]` | Envía la cola de correos `cmp_notificaciones` (lo corre el planificador cada minuto) |
| `dga:intentos-borrado` | Pasa a la bitácora y avisa a Dirección los intentos de borrado detectados por los triggers (planificador, cada 5 min) |
| `dga:generar-instalador` | Regenera `database/install_*.sql` (volver a correrlo cada vez que se agregue o cambie una migración) |
| `schedule:run` | El **único cron** del servidor (cada minuto); qué corre y cuándo está en `routes/console.php` (`php artisan schedule:list`) |

Reglas del producto que no deben romperse: **nada se borra** (solo cancelar/desactivar con motivo; la bitácora es inmutable; los intentos de borrado se bloquean, se registran y se avisan a Dirección).
Por eso las migraciones no tienen reversa y `migrate:fresh`, `migrate:rollback`, `migrate:reset`, `migrate:refresh` y `db:wipe` están **bloqueados**.

## Novedad: catálogo de proveedores y ruteo de pagos (Tesorería / Cuentas por pagar)

Control de **a quién se le paga, con qué datos y por qué canal**. Resumen para quien administra la API (el detalle está en `ARQUITECTURA.md` §9, `SEGURIDAD.md` y `GUIA_PARA_DESARROLLO.md`):

- **Tabla `cmp_proveedores`** (migraciones `m202` y `m203`): solo se registra el proveedor **elegido** para una compra, no todos los cotizados. Tipo `remision` (se paga en efectivo) o `factura` (transferencia o tarjeta); RFC único; CLABE con dígito verificador; dirección fiscal y CP.
- **Compuerta:** una requisición no pasa a `en_autorizacion` sin proveedor activo y completo en el catálogo (`Domain/Compras/Proveedores.php`, `Reglas::requisitosEstado`).
- **Ruteo del pago:** efectivo → **Tesorería** (aviso `tesoreria_fondos`, `entrega_efectivo`); transferencia o tarjeta → **Cuentas por pagar** (rol nuevo `cuentas_por_pagar`, aviso `pago_pendiente`, movimientos `transferencia` / `pago_tarjeta` con `cmp_dinero.referencia`).
- **Separación de funciones:** quien compra (Adquisiciones) da de alta al proveedor pero no cambia la razón social, el RFC, la CLABE ni la baja de uno ya registrado.
- **Para instalarlo:** además de las migraciones, crear la cuenta del rol `cuentas_por_pagar` (`php artisan dga:usuario crear … --rol=cuentas_por_pagar`) y cargar su participante en el directorio con el correo real (`DEPLOY_HOSTINGER.md`, pasos 9 y 15).

## Novedad: reglas de cotización por monto y «compra menor» (migraciones `m204` y `m205`)

Decisión de Desarrollo Organizacional para Finanzas/Dirección (detalle en `ARQUITECTURA.md` §9.2, `SEGURIDAD.md` y `GUIA_PARA_DESARROLLO.md` §3.6). La regla vigente **reemplaza** a la de «mínimo una cotización para todo» (que fue `m204`):

| Monto de la compra (cotización elegida, IVA incluido) | Qué se exige |
|---|---|
| **Menos de $100** | Autorización de Finanzas, sin cotización: solo el **registro de compra menor** (`cmp_cotizaciones.es_registro = 1`; parámetro `umbral_sin_cotizacion` = 100). |
| **$100 a $999.99** | **1 cotización** completa. |
| **$1,000 o más** (estricto: $1,000.00 ya entra) | **3 cotizaciones completas de 3 proveedores distintos** (el nombre se compara sin distinguir mayúsculas, acentos ni espacios sobrantes). |
| **$1,000 o más con excepción** | Basta **1 cotización** si hay una **excepción documentada** de uno de tres tipos: `especializado` (producto o servicio especializado / proveedor único), `adjudicacion_directa` (instruida por `ceo` o `dga`) o `urgencia`. La justificación escrita (mínimo 15 caracteres) es obligatoria. |

- **Compra menor (m204, sin cambio):** la hace cumplir `CotizacionesGuard` (un solo registro activo por requisición y excluyente con las cotizaciones normales activas) y `Reglas::problemaRegistro` (al pasar a `en_autorizacion`: monto **menor** al umbral y precio en todas las partidas). Con monto ≥ umbral el servidor responde «Una compra menor (solo registro) aplica únicamente por debajo de $100; para este monto registra una cotización completa.» (con el umbral real). La leyenda «Compra menor (menos de $100): sin cotización, solo registro» sale en la app, la liga pública y el correo.
- **Parámetros (`cmp_config`, 18 claves):** `umbral_cotizacion_simple` = **1000** (compras con monto *menor a* este valor basta 1 cotización) y `cotizaciones_minimas` = **3**; `umbral_sin_cotizacion` = 100. Ya no son «ejemplo por confirmar».
- **Migración `m205`:** agrega `cmp_requisiciones.excepcion_tipo` y `excepcion_instruida_por` (con `CHECK` y coherencia: «quién instruyó» va lleno si y solo si el tipo es `adjudicacion_directa`) y cambia los dos valores de fábrica **solo si siguen valiendo el valor anterior** (`cotizaciones_minimas` 1 → 3; `umbral_cotizacion_simple` 2000 → 1000; si Finanzas ya los cambió, no se pisan). La justificación sigue en la columna que ya existía, `excepcion_cotizaciones`.
- **El servidor hace cumplir la regla** (antes solo la pantalla): `Reglas::problemaCotizaciones`, dentro de `Reglas::requisitosEstado('en_autorizacion')`, rechaza el envío a autorización con «Para compras de $1,000 o más se requieren 3 cotizaciones de proveedores distintos (hay N). Registra las faltantes o documenta la excepción (producto especializado, adjudicación directa de CEO/DGA o urgencia).» También exige que la cotización elegida traiga precio en todas las partidas. `RequisicionesGuard` solo deja editar la excepción en `recibida` o `en_cotizacion` (tipo y justificación se guardan juntos); desde `en_autorizacion` queda congelada.
- **Aviso informativo a Dirección:** cada vez que una compra se envía a autorización amparada en una excepción, el rol `direccion` recibe un correo (tipo `aviso_excepcion_cotizaciones`, «Para tu conocimiento: excepción de cotizaciones en compra de $<monto> · <FOLIO>»), sin liga ni botones: Dirección **no autoriza**. Una vez por envío; lo encola el backend (`Autorizacion::avisarExcepcionCotizaciones`, desde `cmp_solicitar_autorizacion`). No se manda con 3 cotizaciones, con monto menor a $1,000, con registro de compra menor ni con una excepción que no hacía falta.
- **Finanzas lo ve:** `cmp_ver_para_aprobar` devuelve `esRegistro` (por cotización), `umbralSinCotizacion`, `excepcionCotizaciones {tipo, instruidaPor, justificacion}` (o `null`), `cotizacionesCompletas`, `cotizacionesRequeridas` y `umbralCotizacionSimple`. La leyenda «Excepción de cotizaciones: <tipo> — <justificación>» sale en la app, en la liga pública y en el correo de autorización; el seguimiento público del solicitante no muestra nada de esto.
- **Para actualizar una instalación existente:** `php artisan migrate --force` (aplica `m204` y `m205`). **No** reimporte `install_completo.sql` sobre una base ya instalada (los `ALTER` no son re-ejecutables). Pruebas: `tests/t33-compras-compra-menor.mjs` y `tests/t34-compras-tres-cotizaciones.mjs`.

## Mapa de carpetas

| Qué | Dónde |
|---|---|
| Rutas `/api/...` (10) y controladores delgados | `routes/api.php`, `app/Http/Controllers/Dga/` |
| Middleware (cabeceras de seguridad, JWT, límite de cuerpo) y errores `{message, code, details, hint}` | `app/Http/Middleware/`, `app/Exceptions/ErroresApi.php`, `bootstrap/app.php` |
| **Motor de reglas** (Db, Writer, Rest, Rpc, Policy, Guards, Audit, Storage) | `app/Dga/` |
| Reglas de negocio por módulo (guards y RPC): Inventario y Compras (el catálogo de proveedores vive en `Compras/Proveedores.php` y `Compras/Guards/ProveedoresGuard.php`; la compra menor y la regla de cotizaciones, en `Compras/Guards/CotizacionesGuard.php`, `Compras/Guards/RequisicionesGuard.php` y `Compras/Reglas.php`) | `app/Dga/Domain/Inventario/`, `app/Dga/Domain/Compras/` (cada uno con su `registro.php`) |
| Comandos `dga:*` | `app/Console/Commands/` |
| Ajustes (todo sale de `.env`, valores por defecto seguros) | `.env.example` (documentado) y `config/dga.php` |
| **Permisos por tabla y rol** | `config/dga_politicas.php` |
| Tareas programadas | `routes/console.php` |
| Migraciones (12 clases, una por cada SQL de `database/sql/`; la última, `m205`) | `database/migrations/`, `database/sql/` |
| Instalación por phpMyAdmin (sin SSH) | `database/install_completo.sql`, `install_sin_triggers.sql`, `install_solo_triggers.sql` |
| Plantilla de participantes (sin datos reales) | `database/semilla_participantes.ejemplo.sql` |
| Puerta pública (en Hostinger va a `public_html/api/`) | `public/` (`index.php`, `.htaccess`, `.user.ini`) |
| Pruebas de aceptación (Node; 27 archivos `t01…t34`) | `tests/` |

## Despliegue en Hostinger (resumen)

La aplicación Laravel va **fuera** de `public_html` (p. ej. `/home/USUARIO/dga-backend/`, con `vendor/` y `.env`) y en `public_html/api/` solo se copian `public/index.php`, `public/.htaccess` y `public/.user.ini`, más un
`root.local.php` que devuelve la ruta de la aplicación:

```php
<?php return '/home/USUARIO/dga-backend';   // o relativa a public_html/api, p. ej. '../../dga-backend'
```

Si falta o es incorrecta, la API contesta `500 {"message":"Servicio no disponible: no se encuentra el backend (revise root.local.php)."}`. La URL pública siempre es `/api/...`.
La base se instala con `php artisan migrate --force` (SSH o cron de una sola vez) **o** importando `database/install_completo.sql` en phpMyAdmin (equivalente; `artisan migrate` después dice «Nothing to migrate»).
Cron de hPanel (cada minuto): `cd /home/USUARIO/dga-backend && php artisan schedule:run >> /dev/null 2>&1` (con la ruta de PHP 8.3 que corresponda). Detalle completo, errores típicos y listas de verificación: `DEPLOY_HOSTINGER.md`.

## Pruebas

```bash
node tests/run-all.mjs t05          # un archivo (filtro por nombre; t01 … t34)
```
Requieren PHP 8.3 y un MySQL de pruebas (variables `PHP_BIN PHP_INI MYSQL_BIN MYSQL_HOST MYSQL_PORT MYSQL_USER MYSQL_PASS`); cada prueba crea y **borra** su propia base `dga_t_*` (nunca apunte a una base real).
La configuración de cada prueba va por variables de entorno y por `DGA_CONFIG_OVERRIDE` (archivo PHP que se mezcla sobre `config('dga')`; solo para pruebas). Detalle, requisitos y cómo escribir una nueva: `GUIA_PARA_DESARROLLO.md` §4.
# vault
