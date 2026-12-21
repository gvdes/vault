# Guía de despliegue en Hostinger (Laravel 13 + MySQL)

Guía principal para instalar la **Plataforma DGA · Inventarios + Compras Indirectas** en un hosting compartido de Hostinger. Está escrita para una persona técnica que
**no conoce el proyecto**. Siga los pasos en orden y marque las casillas. Para entender el diseño use `ARQUITECTURA.md`; para qué está y qué no está protegido, `SEGURIDAD.md`;
para hacer cambios después, `GUIA_PARA_DESARROLLO.md`.

- Se instala la **aplicación web** (`quasar-app/`, compilada a archivos estáticos) y la **API** (`backend-laravel/`, Laravel 13 con `vendor/`) con una base **MySQL/MariaDB**.
- Todo vive en **un solo dominio** (por ejemplo `https://dga.empresa.mx`): la aplicación en la raíz y la API en `/api`.
- En esta guía: `USUARIO` = su usuario de hosting (algo como `u123456789`), `DOMINIO` = su dominio o subdominio (p. ej. `dga.empresa.mx`), `PHP` = la ruta del PHP **8.3** que
  use en la consola (ver el paso 1). Cámbielos en cada comando.
- Los menús de hPanel cambian de nombre de vez en cuando; si algo no se llama igual, busque el equivalente.
- **Nunca** use `php artisan migrate:fresh`, `migrate:refresh`, `migrate:reset`, `migrate:rollback` ni `db:wipe`: están **bloqueados a propósito** (nada se borra).
- **Fase 1 «solo inventario»:** la plataforma arranca con el módulo de Compras **apagado** (`DGA_MODULO_COMPRAS=false`, §5.3). Instalación nueva: siga esta guía; el `.env.example` ya trae `DGA_MODULO_COMPRAS=false`, así que un `.env` copiado de él arranca en solo inventario (verifique que la línea siga en `false`). **Instalación que ya existe: vaya al §16.5** (3 migraciones nuevas, receta de variables y cómo volver a encender Compras). Se mencionan las pruebas de Compras en esta guía porque el módulo sigue construido; con el interruptor apagado se omiten.

---

## 0. Mapa: cómo queda todo al final

```
/home/USUARIO/
├── dga-backend/                      <- PRIVADO, fuera de la web: la aplicación Laravel completa
│   ├── app/  bootstrap/  config/  database/  routes/  vendor/  artisan  composer.json  composer.lock
│   ├── .env                          <- secretos (lo crea usted a partir de .env.example)
│   ├── .htaccess                     (niega todo, por si acaso)
│   └── storage/                      <- archivos subidos, logs, caché. PHP debe poder escribir aquí
│       ├── app/dga/files/   framework/   logs/
└── domains/DOMINIO/public_html/      <- PÚBLICO: lo único que ve internet
    ├── index.html  assets/  favicon.svg  .htaccess      <- la aplicación (contenido de quasar-app/dist/spa)
    └── api/                                              <- la puerta de la API (solo 4 archivos)
        ├── index.php  .htaccess  .user.ini               (de backend-laravel/public/)
        └── root.local.php            <- dice dónde está dga-backend
```

**Por qué así:** el código PHP, `.env` (contraseña de la base, secreto de las sesiones, contraseña del correo) y los archivos subidos **no deben poder descargarse por URL**. Dentro de
`public_html/api/` solo hay el «portero» (`index.php`), que carga el resto desde `dga-backend`.

**No se sube a producción:** `tests/` (son de desarrollo), `public/` como carpeta (sus archivos van a `public_html/api/`), ni un `.env` con datos reales a ningún repositorio o paquete.

---

## 1. Requisitos

- [ ] **Plan de hosting** compartido (o Cloud) con **PHP, MySQL, cron jobs** y buzones de correo. Verifique que incluya **Cron Jobs** con frecuencia mínima de 1 minuto (sin cron no salen los correos ni se
  procesan los intentos de borrado). **SSH** y **Composer** son muy convenientes; sin ellos hay alternativas (pasos 4.3 y 8).
- [ ] **PHP 8.3** (obligatorio: `composer.json` pide `^8.3` y `vendor/composer/platform_check.php` detiene la aplicación con PHP menor) con las extensiones: `pdo_mysql`, `mbstring`, `json`,
  `ctype`, `fileinfo`, `openssl`, `hash`, `tokenizer`, `filter` (son las que revisa `dga:diagnostico`). Hostinger suele traerlas activas.
- [ ] **MySQL 8.0** (probado en 8.0.44) **o MariaDB 10.6** (no probado; ver el final de la guía). La app usa tipos `JSON`, `CHECK` y columnas generadas.
- [ ] **Dominio o subdominio con HTTPS** (certificado SSL gratuito). Obligatorio: la contraseña y la sesión viajan por la red.
- [ ] **Un buzón de correo corporativo** (p. ej. `compras@empresa.mx`) para los correos de aprobación, con **SPF, DKIM y DMARC** publicados (ver el paso 5.4).
- [ ] **Una computadora con Node 18+** para compilar la aplicación (Hostinger compartido no compila) y, si no hay Composer en el servidor, con **PHP 8.3 y Composer** para armar `vendor/` (paso 4.3).

### Cambiar la versión de PHP en hPanel
hPanel → **Sitios web** → su dominio → **Administrar** → **Avanzado → Configuración de PHP**. En *Versión de PHP* elija **8.3** y guarde. En *Extensiones* confirme las de arriba. En *Opciones de PHP* se ajustan
`upload_max_filesize`, `post_max_size`, `memory_limit` y `max_execution_time` (paso 4.5).

> Esa configuración es la del **sitio web**. La **línea de comandos (SSH) y el cron pueden usar otra versión de PHP**. Compruébelo: por SSH `php -v`; si no dice 8.3, busque la ruta de la versión correcta
> (`ls /opt/alt` y use, por ejemplo, `/opt/alt/php83/usr/bin/php`). Esa es su `PHP` en esta guía. Sin SSH, vea el paso 8.C.

---

## 2. Datos que debe tener a la mano

| Dato | Ejemplo | Dónde se obtiene |
|---|---|---|
| `USUARIO` (usuario de hosting) | `u123456789` | hPanel → Archivos / SSH |
| `DOMINIO` | `dga.empresa.mx` | el que usará la plataforma |
| Nombre de la base, usuario y contraseña de MySQL | `u123456789_dga` | se crean en el paso 3 |
| Buzón SMTP: dirección y contraseña | `compras@empresa.mx` | hPanel → Correos electrónicos |
| Secreto de sesiones (`DGA_JWT_SECRET`) | 96 caracteres al azar | se genera en el paso 5.1 |
| Llave de Laravel (`APP_KEY`) | `base64:…` | se genera en el paso 5.2 |

---

## 3. Crear la base de datos

- [ ] hPanel → **Bases de datos → Administración de bases de datos** → *Crear una nueva base de datos MySQL y usuario*.
- [ ] Nombre de la base, usuario y contraseña. Hostinger les antepone su prefijo (`u123456789_dga`). Use una **contraseña larga** (evite `"`, `'`, `\`, `#` y `$` para no tener problemas al copiarla en `.env`; si la lleva, póngala entre comillas dobles).
- [ ] Anote: **nombre de la base**, **usuario** y **contraseña**. El servidor es **`localhost`** (puerto 3306).
- [ ] Verifique que el usuario tenga **todos los permisos** sobre esa base (por omisión los tiene).

> Un solo usuario de base basta para empezar. Endurecimiento recomendado cuando todo funcione: un usuario **sin DROP ni DELETE** para la web (ver `SEGURIDAD.md`, §5).

---

## 4. Subir los archivos

Puede usar el **Administrador de archivos** de hPanel (subir un `.zip` y *Extraer*), **FTP/SFTP** (FileZilla) o SSH. Los archivos ocultos (`.htaccess`, `.user.ini`, `.env`) **sí deben subirse**: active *Mostrar archivos ocultos*.

### 4.1 La aplicación → `/home/USUARIO/dga-backend/` (fuera de `public_html`)
Cree la carpeta `dga-backend` **al mismo nivel que `domains/`**, no dentro de `public_html`. Suba dentro de ella, de `backend-laravel/`:

| De `backend-laravel/` | Va a `dga-backend/` | ¿Se sube? |
|---|---|---|
| `app/`, `bootstrap/`, `config/`, `database/`, `routes/` | igual | **Sí** |
| `storage/` (estructura vacía) | `storage/` | **Sí** (o créela, ver abajo) |
| `artisan`, `composer.json`, `composer.lock`, `.env.example`, `.htaccess`, `.gitignore` | igual | **Sí** |
| `vendor/` | `vendor/` | **Sí**, ver 4.3 |
| `public/` | — (sus archivos van a `public_html/api/`) | No, ver 4.2 |
| `tests/` | — | **No** |
| `.env` | — | **No**: se crea en el paso 5 |

- [ ] Compruebe que existen (créelas vacías si faltan; un `.zip` no siempre conserva carpetas vacías): `storage/app`, `storage/framework/cache`, `storage/framework/sessions`, `storage/framework/views`, `storage/logs` y `bootstrap/cache`. Permisos **755** (por omisión) y propietario = su usuario de hosting.

### 4.2 La puerta de la API → `public_html/api/`
Cree `public_html/api/` (para un subdominio, la carpeta del subdominio; ver 4.4). Copie **solo estos 3 archivos** de `backend-laravel/public/`:

- [ ] `index.php`
- [ ] `.htaccess` (oculto)
- [ ] `.user.ini` (oculto)

Y cree el cuarto archivo, **`root.local.php`**, en esa misma carpeta, con **la ruta absoluta de la aplicación**:

```php
<?php return '/home/USUARIO/dga-backend';
```

> También se acepta una ruta relativa a `public_html/api/` (p. ej. `'../../../../dga-backend'`). La absoluta es menos propensa a errores.
> Si `root.local.php` falta o apunta a una ruta equivocada, la API responde `500 {"message":"Servicio no disponible: no se encuentra el backend (revise root.local.php)."}`.
> Para conocer la ruta exacta use `pwd` por SSH o `dga:diagnostico` (línea «carpeta de la aplicación (la que va en root.local.php)»).

### 4.3 `vendor/` (las librerías de Laravel)
Elija una:

- **A. Con SSH y Composer (preferida):** en `dga-backend/`, `composer install --no-dev --optimize-autoloader` (con el PHP 8.3 del servidor: `PHP /usr/bin/composer install …` si `composer` usa otro PHP).
  Verifique que `composer` exista (`composer -V`); si no, suba `composer.phar` y use `PHP composer.phar install --no-dev --optimize-autoloader`.
- **B. `vendor/` precompilado:** en su computadora, con **PHP 8.3** y Composer, dentro de `backend-laravel/`: `composer install --no-dev --optimize-autoloader`, y suba la carpeta `vendor/` completa (son ~40 MB; comprímala en `.zip` y extráigala en el servidor).
  Las librerías son PHP puro y sirven entre sistemas operativos. **No** use un `vendor/` que incluya paquetes de desarrollo en producción si puede evitarlo.
- Si `vendor/` falta o está incompleto, la API responde `500 {"message":"Servicio no disponible: configuración incompleta."}` (el detalle queda en el log de PHP del hosting).

### 4.4 Subdominios
Hostinger crea la carpeta de un subdominio **dentro de `public_html` del dominio principal** (p. ej. `domains/empresa.mx/public_html/dga`). La aplicación (`dga-backend`) debe seguir **fuera** de toda carpeta pública, en `/home/USUARIO/dga-backend`. Cuide que el `.htaccess` del dominio
principal (si es un WordPress, por ejemplo) no reescriba las rutas del subdominio.

### 4.5 Límites de subida (`upload_max_filesize`)
La plataforma acepta archivos de hasta **10 MB** (`DGA_STORAGE_MAX_BYTES`). PHP trae a veces límites menores (2 MB o 8 MB).
- [ ] hPanel → Configuración de PHP → *Opciones de PHP*: `upload_max_filesize` = **12M**, `post_max_size` = **16M**, `memory_limit` = **256M**, `max_execution_time` = **120**.
- [ ] Si no existe esa pantalla, agregue `upload_max_filesize = 12M` y `post_max_size = 16M` a `public_html/api/.user.ini` (PHP lo relee en unos 5 minutos).
- Si se excede, la API responde `413` con un mensaje en español que dice qué directiva subir.

---

## 5. La configuración: `.env`

- [ ] Copie `dga-backend/.env.example` a **`dga-backend/.env`** y edítelo (Administrador de archivos → clic derecho → Editar; o por SSH `cp .env.example .env`).
- [ ] Este archivo contiene secretos: **nunca** lo ponga dentro de `public_html`, ni en un repositorio, ni lo envíe por correo. Está bloqueado por web (`.htaccess`), pero la protección real es que esté fuera de la web.
- [ ] Si un valor lleva espacios o `#`, póngalo entre comillas dobles.

### 5.1 Generar `DGA_JWT_SECRET` (el secreto de las sesiones)
Debe ser una cadena **aleatoria de 64 caracteres o más**. Si es corta (< 32), está vacía o empieza por `CAMBIAR`, la API **se niega a funcionar** (error 500, a propósito). Elija una forma:

- Con PHP (SSH, o en su computadora): `php -r "echo bin2hex(random_bytes(48));"`
- Windows PowerShell:
  ```powershell
  $b = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join ''
  ```
- Linux / macOS / Git Bash: `openssl rand -hex 48`

> **No use generadores en línea** para claves o contraseñas. Cambiar `DGA_JWT_SECRET` más adelante **cierra todas las sesiones** (nadie pierde datos; solo vuelve a iniciar sesión).

### 5.2 Generar `APP_KEY` (la llave de Laravel)
- Con SSH: `cd ~/dga-backend && PHP artisan key:generate` (escribe `APP_KEY=base64:…` en `.env`; necesita que `.env` exista con la línea `APP_KEY=`).
- Sin SSH: en su computadora `php -r "echo 'base64:'.base64_encode(random_bytes(32)).PHP_EOL;"` y pegue el resultado en `APP_KEY=`.
- La API no usa `APP_KEY` para sesiones ni cifrado de datos (es JWT propio), pero Laravel la exige para arrancar y `dga:diagnostico` marca `[FALLO]` si está vacía. No la cambie sin necesidad.

### 5.3 Cada variable (las que importan en Hostinger)

| Variable | Qué es y qué poner |
|---|---|
| `APP_ENV` | `production`. (Con `production`, `php artisan migrate` exige `--force`.) |
| `APP_DEBUG` | `false`. **Siempre** en producción. |
| `APP_URL` | `https://DOMINIO` |
| `APP_KEY` | La del paso 5.2. |
| `SESSION_DRIVER` / `CACHE_STORE` / `QUEUE_CONNECTION` | `array` / `file` / `sync` (la API no tiene sesión ni colas; déjelos así). |
| `LOG_CHANNEL` / `LOG_LEVEL` | `dga` / `info`. Un archivo por día en `storage/logs/app-AAAA-MM-DD.log`, sin contraseñas ni tokens. `DGA_LOG_DIAS` = 90 (0 = conservar todos). |
| `DB_HOST`, `DB_PORT` | `localhost`, `3306` |
| `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` | Los del paso 3 (con el prefijo `u123456789_`). |
| `DGA_ENTORNO` | `produccion` (oculta los detalles de los errores). `desarrollo` solo en pruebas. |
| `DGA_CONFIAR_PROXY` | `false`. Póngalo en `true` **solo** si hay un proxy/CDN de confianza que **añada** la IP real al final de `X-Forwarded-For`. Si hay uno y queda en `false`, el límite de tasa vería a todos como una sola IP. |
| `DGA_CORS_ORIGENES` | Con la app y la API **en el mismo dominio** déjelo **vacío**. Si el front vive en otro dominio: `https://DOMINIO-DEL-FRONT` (sin `/` final; varios separados por coma). **Nunca `*`.** |
| `DGA_JWT_SECRET` | La cadena del paso 5.1. |
| `DGA_JWT_TTL` / `DGA_JWT_REFRESH_MAX` / `DGA_JWT_REFRESH_GRACIA` | `28800` (8 h) · `604800` (7 días; 0 = sin tope) · `60` (segundos que el token anterior sigue valiendo tras renovarse). |
| `DGA_BCRYPT_COST` | `12` (en hosting lento puede bajarse a 11). |
| `DGA_LOGIN_MAX_FALLOS` / `DGA_LOGIN_VENTANA_MIN` / `DGA_LOGIN_MAX_FALLOS_IP` | `5` / `15` / `30` → bloqueo temporal (HTTP 429). Valores de fábrica sensatos. |
| `DGA_MAX_CUERPO` | `2097152` (2 MB por petición JSON). |
| `DGA_TASA_*` | Opcionales: límite por IP de lo público (ver `ARQUITECTURA.md` §12). |
| `DGA_STORAGE_RUTA` / `DGA_STORAGE_CACHE` | Por omisión dentro de `storage/` (fuera de la web). Solo cámbielas si quiere otra carpeta **fuera de `public_html`** (`dga:diagnostico` marca `[FALLO]` si quedan dentro). |
| `DGA_STORAGE_URL_PUBLICA` | `https://DOMINIO/api/storage`. Comienzo de las URLs guardadas para fotos, facturas y responsivas. **Si algún día cambia el dominio, esas URLs guardadas deberán actualizarse.** |
| `DGA_STORAGE_MAX_BYTES` | `10485760` (10 MB; suba también `upload_max_filesize`, paso 4.5). |
| `DGA_SCHEMA_CACHE_TTL` | `600` (segundos que se guarda la estructura de la base; `0` = sin caché). |
| `DGA_BITACORA_EN_PHP` | `true` (déjelo así: la bitácora la escribe PHP). |
| `DGA_TRIGGERS_INSTALAR` | `true`. `false` hace que `migrate` omita los triggers a propósito (se instalan después con `dga:triggers`). |
| `DGA_MODULO_COMPRAS` | **Interruptor del módulo de Compras Indirectas** (Fase 1 «solo inventario»). `true` = encendido (valor por omisión: no cambia nada en una instalación existente); **`false` = apagado**: el servidor responde 503 `modulo_inactivo` a las RPC `cmp_*` y a las escrituras de Compras, y la app oculta Compras. Para la Fase 1 déjelo en `false` (el `.env.example` ya lo trae así; si la línea falta en el `.env`, el código usa `true`). Tras cambiarlo: `php artisan config:clear`. Detalle y cómo volver a encenderlo: §16.5. |
| `MAIL_*`, `DGA_SMTP_*` | Correo saliente: ver 5.4. |
| `DGA_TEST_PERMITIR_RELOJ`, `DGA_RPC_EJEMPLOS`, `DGA_BOOTSTRAP_EXTRA` | **`false`, `false`, vacío.** Son ganchos de pruebas: en producción permitirían adelantar el reloj. |

**Zona horaria:** no hay variable para esto. La base y la API trabajan en **UTC**; la aplicación muestra la hora local del navegador y los correos y las alertas formatean en **`America/Mexico_City`**. No toque la zona horaria de PHP ni de MySQL.

Si más adelante cambia `.env` y la configuración estaba en caché (`php artisan config:cache`), corra `php artisan config:clear`. No es necesario usar `config:cache` (no se probó con él).

### 5.4 Correo saliente
Cree el buzón en hPanel → **Correos electrónicos** (p. ej. `compras@empresa.mx`). Los correos se envían con el **correo estándar de Laravel** (Symfony Mailer, `config/mail.php`) desde el comando `dga:enviar-correos`, que corre el planificador cada minuto (paso 10).

```
MAIL_MAILER=smtp
MAIL_HOST=smtp.hostinger.com
MAIL_PORT=465                 # 465 = SSL implícito (MAIL_SCHEME=smtps)  |  587 = STARTTLS (MAIL_SCHEME=smtp)
MAIL_SCHEME=smtps
MAIL_USERNAME=compras@empresa.mx        # la dirección completa del buzón
MAIL_PASSWORD="LA-CONTRASEÑA-DEL-BUZÓN"
MAIL_REQUIRE_TLS=true          # STARTTLS obligatorio: si el servidor no lo ofrece no se envía nada (ni la contraseña)
MAIL_TIMEOUT=30               # segundos para conectar y por cada respuesta del servidor
MAIL_VERIFY_PEER=true         # NO poner false fuera de pruebas
MAIL_FROM_ADDRESS=compras@empresa.mx    # debe ser el mismo buzón (o un alias del mismo)
MAIL_FROM_NAME="Compras Grupo Vizcarra"
```

- `MAIL_MAILER` **debe ser `smtp`**: con `log` o `array` no sale ningún correo real.
- Reglas del emisor (opcionales, con valores de fábrica): `DGA_SMTP_LOTE` 10 (máx. 25), `DGA_SMTP_MAX_SEGUNDOS` 50, `DGA_SMTP_BACKOFF_BASE_SEG` 120, `DGA_SMTP_ATASCADOS_MINUTOS` 10, `DGA_SMTP_ATASCADOS_ACCION` `error`, `DGA_SMTP_REDIRIGIR_A` vacío.
- **`DGA_SMTP_REDIRIGIR_A`** (para las pruebas): si lo llena (p. ej. con su correo), **todo** el correo del sistema sale solo a esa dirección, con `[PRUEBA → destinatario real]` en el asunto. **Déjelo vacío en producción.**
- Si el dominio usa los DNS de Hostinger, **SPF y DKIM** se publican solos; si no, publíquelos en su proveedor de DNS junto con **DMARC**, o los correos caerán en spam. Los límites de envío del plan (correos por hora/día) los fija Hostinger: el ajuste `correo_limite_diario` de la base (400 de fábrica) debe ser menor.

### 5.5 Ajustes que viven en la base (`cmp_config`)
Se cambian **después** de instalar la base (paso 8), con la semilla de participantes o desde la aplicación (*Directorio → Reglas*, solo las reglas de Compras). **Excepción: `correo_dominios_permitidos` no aparece en la pantalla**: se edita por SQL o por la API como `admin` (§16.4).
- `url_base`: `"https://DOMINIO"` (sin `/` final; **vacía deja rotas las ligas de los correos**).
- `correo_dominios_permitidos`: `["empresa.mx"]`. **Vacía = el sistema no envía correo a nadie** (a propósito). Cada entrada es una **dirección exacta** (si lleva «@» en medio) o **todo un dominio** (`empresa.mx` o `@empresa.mx`, sin subdominios). **Un líder de área cuyo correo no esté cubierto queda registrado pero no recibe avisos.** Cómo editarla conservando lo que ya tiene: §16.4.
- `correo_remitente_nombre`, `correo_responder_a`, `copias_respaldo`, `correo_limite_diario`, `umbral_direccion` (50,000), etc.
- **Reglas de cotización** (decididas por Desarrollo Organizacional; vienen ya con su valor de fábrica, no hay que tocarlas al instalar): `umbral_sin_cotizacion` = **100** (una compra **menor** a $100 no requiere cotización, solo el registro del proveedor y el precio; sigue requiriendo la autorización de Finanzas), `umbral_cotizacion_simple` = **1000** (compras **menores a** $1,000: basta 1 cotización) y `cotizaciones_minimas` = **3** (desde $1,000, incluido, se exigen 3 cotizaciones completas de 3 proveedores distintos, salvo excepción documentada: producto o servicio especializado, adjudicación directa de CEO/DGA o urgencia, con justificación; con excepción basta 1). **El servidor las hace cumplir** al enviar a autorización, no solo la pantalla. Se editan en la app (*Directorio → Reglas*, solo `admin`) para que quede en la bitácora. Hay **18** claves en total.

---

## 6. Permisos de carpetas

- [ ] `storage/` y `bootstrap/cache/` (y todo lo que haya dentro) deben ser **escribibles por PHP**: carpetas **755** (o 750) y archivos **644**, propietario = su usuario de hosting (en hosting compartido PHP corre como su usuario; no hace falta 777).
- [ ] La carpeta de archivos subidos (`storage/app/dga/files`) y la de caché del esquema (`storage/framework/cache/dga`) las crea la API al usarse.
- [ ] `dga:diagnostico` (paso 11) revisa que se pueda escribir en todas.

---

## 7. Comprobación rápida de `vendor/`, `.env` y la puerta
Antes de crear las tablas, abra `https://DOMINIO/api/salud`. Debe responder `{"ok":true}` en cuanto `.env` tenga bien los datos `DB_*` (solo hace un `SELECT 1`; no necesita tablas). Si responde `500` con «configuración incompleta», revise `vendor/`, `.env` y la versión de PHP (cuadro de errores, §18); con «no se encuentra el backend», `root.local.php`.

---

## 8. Crear las tablas y el primer administrador

Hay **tres rutas**. Elija **una** (la A si tiene SSH; la B es la más común sin SSH; la C si ninguna de las dos le sirve). Cualquiera deja la base idéntica. En todas, `.env` ya debe tener `DB_*` correctos.

### 8.A Con SSH (la más simple)
hPanel → Avanzado → **Acceso SSH** (actívelo y anote host, puerto y usuario). Después:

```bash
ssh -p PUERTO USUARIO@HOST
cd ~/dga-backend
PHP -v                                   # debe decir 8.3; si no, use la ruta completa (paso 1)
PHP artisan migrate --pretend            # opcional: muestra las sentencias SQL sin ejecutar nada
PHP artisan migrate --force              # crea las tablas, semillas y triggers (15 migraciones)
PHP artisan dga:diagnostico              # revisa todo
PHP artisan dga:usuario crear admin --nombre="Administrador" --rol=admin --generar
```
- `--force` es obligatorio con `APP_ENV=production`. `php artisan migrate:status` lista lo aplicado.
- Si el hosting **no permite triggers** (error 1419/1227), `migrate` lo detecta, lo avisa, **omite** los triggers y continúa (las tres migraciones de triggers —`m004`, `m201` y `m203`— quedan registradas como aplicadas; se instalan después con `dga:triggers`). También puede forzarlo con `DGA_TRIGGERS_INSTALAR=false` en `.env`. Ver 8.D.
- `--generar` imprime una contraseña de 16 caracteres **una sola vez**: anótela. Otras formas: `--password-env=VARIABLE` o `--password-stdin` (evite poner contraseñas en el comando).

### 8.B Con phpMyAdmin (sin SSH)
`database/install_completo.sql` contiene **todas las migraciones en orden** más su registro en la tabla `migrations` de Laravel, así que después `artisan migrate` responde «Nothing to migrate» y no repite nada.

- [ ] hPanel → Bases de datos → Administración → su base → **Entrar a phpMyAdmin**.
- [ ] **Seleccione la base** en el panel izquierdo (el archivo no contiene `CREATE DATABASE` ni `USE`).
- [ ] Pestaña **Importar** → *Elegir archivo* → `install_completo.sql` (en su computadora, en `backend-laravel/database/`) → codificación **utf-8** → **Importar**.
- [ ] Debe terminar con «La importación se ha finalizado correctamente» y **sin errores**. Quedan **42 tablas** (41 de la plataforma + `migrations`) y, si el hosting lo permite, **50 triggers**.

El archivo tiene dos partes marcadas:
- **PARTE A** (`INICIO PARTE A` … `FIN PARTE A`): esquema y semillas (12 migraciones: `m001`, `m002`, `m003`, `m005`, `m101`, `m102`, `m202`, `m204`, `m205`, `m103`, `m104`, `m105`). **Obligatoria.**
- **PARTE B** (`INICIO PARTE B` … `FIN PARTE B`): los 50 **triggers** (3 migraciones: `m004`, `m201`, `m203`), defensa extra. **Opcional**: la API ya impide borrar y modificar lo protegido.

**Si el hosting no permite triggers**, la importación se detendrá al llegar a la PARTE B con el error `#1419 - You do not have the SUPER privilege and binary logging is enabled` (o `#1227`). **No pasa nada**: la PARTE A ya quedó completa. Dos opciones: dejar la base así, o (para un registro limpio) vaciar la base y usar **`install_sin_triggers.sql`**, que contiene solo la PARTE A. Para instalar los triggers después: `install_solo_triggers.sql` o `php artisan dga:triggers`. Ver 8.D.

> Si cambian las migraciones, regenere los tres archivos con `php artisan dga:generar-instalador` (no necesita base de datos; dos corridas dan archivos idénticos).
> Si phpMyAdmin se detiene a medias: seleccione todas las tablas → *Eliminar* y reimporte. Si el límite de tamaño le estorba (el archivo pesa ~120 KB), use `install_sin_triggers.sql` y luego `install_solo_triggers.sql`.

Después de importar, cree el primer administrador (8.C, comando de usuario, o el `INSERT` de abajo).

### 8.C Con un cron de una sola vez (sin SSH ni phpMyAdmin utilizable)
hPanel → Avanzado → **Cron jobs**. Se crea una tarea, se espera a que corra, se **lee el resultado** y se **borra la tarea**.

1. [ ] **Averiguar la ruta de PHP.** Cree un cron *personalizado* «cada minuto» con este comando (cambie `USUARIO`):
   ```
   /usr/bin/php -v > /home/USUARIO/dga-backend/storage/salida-php.txt 2>&1; ls -d /opt/alt/php*/usr/bin/php >> /home/USUARIO/dga-backend/storage/salida-php.txt 2>&1
   ```
   Espere el minuto y abra `storage/salida-php.txt`: verá la versión de `/usr/bin/php` y las rutas de las demás versiones. **Use la que sea 8.3** como `PHP` en los comandos siguientes.
2. [ ] **Diagnóstico** (no cambia nada):
   ```
   cd /home/USUARIO/dga-backend && PHP artisan dga:diagnostico > /home/USUARIO/dga-backend/storage/salida-diagnostico.txt 2>&1
   ```
   Léalo. Muestra además la «carpeta de la aplicación» (la que va en `root.local.php`).
3. [ ] **Crear las tablas:**
   ```
   cd /home/USUARIO/dga-backend && PHP artisan migrate --force > /home/USUARIO/dga-backend/storage/salida-migrate.txt 2>&1
   ```
   Debe terminar sin errores. Si hay un error, el archivo dice en qué archivo SQL y en qué sentencia.
4. [ ] **Crear el primer administrador** (la contraseña se genera y queda en el archivo de salida):
   ```
   cd /home/USUARIO/dga-backend && PHP artisan dga:usuario crear admin --nombre="Administrador" --rol=admin --generar > /home/USUARIO/dga-backend/storage/salida-usuario.txt 2>&1
   ```
   Abra `salida-usuario.txt`, **anote la contraseña** y luego **borre ese archivo**.
   *Si prefiere elegir la contraseña:* cree `storage/pw.txt` con la contraseña en **una línea** (10 a 72 caracteres; evite `%`) y use `… dga:usuario crear admin --nombre="Administrador" --rol=admin --password-stdin < /home/USUARIO/dga-backend/storage/pw.txt > …salida-usuario.txt 2>&1`. **Borre `pw.txt` y la salida al terminar.**
5. [ ] **Borre el cron** y todos los archivos `salida-*.txt` y `pw.txt`.

> En un cron, el signo `%` tiene significado especial (escríbalo `\%`). Por eso se evita en las contraseñas. Los demás subcomandos de `dga:usuario` (ligar participante, cambiar rol, etc.) se pueden ejecutar igual, uno por cron.

**Alternativa para el primer administrador: un `INSERT` en phpMyAdmin.** Si no puede ejecutar nada de PHP en el servidor:
1. Genere el hash en **cualquier computadora con PHP** (la contraseña no sale de ahí): `php -r "echo password_hash('SU-CONTRASEÑA-LARGA', PASSWORD_BCRYPT, ['cost'=>12]);"` → algo como `$2y$12$abc…` (60 caracteres).
2. En phpMyAdmin → pestaña **SQL** de su base (pegue el hash completo y entre comillas simples):
   ```sql
   INSERT INTO profiles (id, username, display_name, role, activo, password_hash, created_at, updated_at)
   VALUES (UUID(), 'admin', 'Administrador', 'admin', 1, '$2y$12$PEGUE-AQUÍ-EL-HASH-COMPLETO', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3));
   ```
   El nombre de usuario va en minúsculas, 3 a 64 caracteres (`a-z 0-9 . _ -`).

### 8.D Si el hosting no permite triggers
Es el caso más probable en un plan compartido (error 1419 con registro binario activo). **La plataforma funciona igual**: la API es la barrera principal (nada se borra, las tablas de auditoría no se actualizan, las reglas de Compras se aplican en PHP). Los triggers son una segunda capa que protege contra quien escriba **directo en la base** (p. ej. desde phpMyAdmin).
- Con `migrate`: los omite solos y avisa. `dga:diagnostico` los lista como aviso; `PHP artisan dga:triggers --estado` dice cuántos faltan.
- Con SQL: use `install_sin_triggers.sql`.
- Más adelante, si Hostinger activa `log_bin_trust_function_creators` o concede el permiso: `PHP artisan dga:triggers` (idempotente) o importe `install_solo_triggers.sql`.
- Compense: proteja el acceso a phpMyAdmin/hPanel y use el usuario de BD de la web **sin DROP ni DELETE** (`SEGURIDAD.md`).

### 8.E Verificar que las tablas quedaron
- [ ] phpMyAdmin → la base tiene **42 tablas** (41 de la plataforma, entre ellas `cmp_proveedores`, más `migrations`).
- [ ] `SELECT migration FROM migrations;` → 15 filas (la última, `m105_inv_cargos_perdida_cobro`; `m103` y `m104` van justo antes porque se aplican **después** de `m205` por la fecha de su archivo). (Con `artisan migrate` son 15 aunque se hayan omitido los triggers: Laravel registra esas tres migraciones como aplicadas y por eso los triggers omitidos se instalan con `dga:triggers`, no volviendo a correr `migrate`. Con `install_sin_triggers.sql` son 12.)
- [ ] `SELECT COUNT(*) FROM cmp_catalogo;` → **118**; `cmp_config` → **20**; `cotizaciones_minimas` → `3`; `umbral_cotizacion_simple` → `1000`; `umbral_sin_cotizacion` → `100`; `inv_ubicaciones` → **29**.

---

## 9. Participantes (directorio) y ajustes de correo

La semilla trae la **lista de personas** del flujo de Compras (aprobadores de Finanzas con su **tope de aprobación**, Tesorería, **Cuentas por pagar**, Dirección…) y los ajustes `url_base` / `correo_dominios_permitidos`.

- [ ] Copie `database/semilla_participantes.ejemplo.sql` a un archivo **fuera del paquete que se comparte** (p. ej. `semilla_participantes_REAL.sql`) y reemplace los datos de ejemplo (`@ejemplo.mx`) por los reales: `id`, `nombre`, `correo`, `area`, `puesto`, `roles` (arreglo JSON, p. ej. `'["finanzas"]'`) y `tope_aprobacion` (monto máximo en MXN que puede autorizar; **`NULL` = sin tope**). Cambie también `url_base` y `correo_dominios_permitidos` al final.
  **Los correos reales NO van en el repositorio ni en el paquete**: se entregan por canal privado.
- [ ] Impórtela en phpMyAdmin (pestaña Importar, utf-8) o por SSH: `mysql -u USUARIO_BD -p BASE < semilla_participantes_REAL.sql`.
- [ ] Verifique: `SELECT id, nombre, correo, roles, tope_aprobacion FROM cmp_participantes;`.
- [ ] **Cuentas por pagar:** la plantilla trae un participante de ejemplo con el rol `cuentas_por_pagar` (`cuentas-por-pagar-1`, correo `@ejemplo.mx`). La persona que **paga las transferencias y los pagos con tarjeta** **ya está definida** (Finanzas/Dirección); su nombre y correo **no** van en este paquete: vienen en la **semilla real** (`SEMILLA_CORREOS_REALES_mysql.sql`, por canal privado), con el arreglo de roles `'["cuentas_por_pagar"]'`. Además de cargar esa semilla, **cree su usuario** con `php artisan dga:usuario crear … --rol=cuentas_por_pagar --generar` (paso 15): son dos cosas distintas (el participante recibe los avisos; el usuario entra a la aplicación).
  Ese participante es quien **recibe el aviso «Pago pendiente · FOLIO»** (no lleva CLABE ni dirección). Sin un participante activo con ese rol —y con su correo dentro de `correo_dominios_permitidos`— nadie recibe el aviso aunque la cola de la pantalla sí muestre el pago. El correo de Tesorería, en cambio, ya solo recibe las compras **en efectivo**.
- [ ] **Es idempotente** (se puede correr varias veces; actualiza lo que ya existe). Cuidado: correrla de nuevo restablece el tope a lo que diga el archivo.
- [ ] **No suba la semilla real a `public_html`, ni a un repositorio, ni al paquete que se entrega.** Bórrela del servidor después de correrla.

**Después de la carga inicial, el Directorio se administra en la aplicación** (no hace falta volver a correr la semilla): `admin`, `talento` y `capturista` administran a todos (con las reservas de los roles críticos y el tope, que son solo de `admin`) y `adquisiciones`, **solo a los solicitantes (líderes de área)**; ver §15 («Dos clases de usuarios») y §16.4 (carga de líderes por CSV y lista de correos permitidos).

**Regla vigente de autorización:** decide **solo Finanzas**; basta **un** aprobador cuyo tope cubra el monto de la compra. Dirección **no aprueba**: recibe un aviso informativo de las compras de más de $50,000 (`umbral_direccion`) y de las compras enviadas a autorización con una excepción de cotizaciones (sin botones: «no requiere tu autorización»). Los CEOs ya no participan. Si ningún aprobador activo cubre el monto, la compra no se puede enviar a autorización.

---

## 10. El planificador (cron) y los correos

Laravel usa **un solo cron** que cada minuto ejecuta `schedule:run`; qué corre y cuándo está en `routes/console.php` (`PHP artisan schedule:list` lo muestra):
- `dga:enviar-correos --con-intentos-borrado` **cada minuto**: envía la cola `cmp_notificaciones` por SMTP y, antes, convierte los intentos de borrado detectados por los triggers en bitácora y en una alerta a Dirección.
- `dga:intentos-borrado` cada 5 minutos (respaldo del anterior).

hPanel → Avanzado → **Cron jobs** → *Personalizado* → frecuencia **cada minuto** (`* * * * *`):

```
cd /home/USUARIO/dga-backend && PHP artisan schedule:run >> /dev/null 2>&1
```
- `PHP` = la ruta del PHP **8.3** (paso 1; en cron suele ser otra versión que la del sitio). Compruébela con el cron de una sola vez del paso 8.C.
- **Sin trabajo no imprime nada.** El historial queda en `storage/logs/app-AAAA-MM-DD.log`.
- Códigos de salida de `dga:enviar-correos`: `0` bien · `1` error inesperado (base de datos, excepción) · `2` SMTP no disponible o mal configurado (los correos no se pierden: se reintentan con espera creciente, máximo `correo_max_intentos`=5 y `correo_max_antiguedad_horas`=72 h).
- Pruebas por SSH: `PHP artisan dga:enviar-correos --dry-run` (no envía ni modifica), `-v` (muestra también las corridas sin trabajo), `--solo-id=ID`.
- Un solo cron basta: **no cree además** crons para `dga:enviar-correos` o `dga:intentos-borrado`.

- [ ] El cron creado (cada minuto). Espere 2 minutos: si algún correo estaba en cola debe pasar de `pendiente` a `enviado` y `storage/logs` sin errores.
- [ ] Respaldo diario de la base: ver el paso 14.

---

## 11. Diagnóstico

```bash
PHP artisan dga:diagnostico --smtp
```
Revisa PHP y extensiones, límites de subida (los de la **consola**; el sitio puede tener otros), `.env`, `APP_KEY`, `DGA_JWT_SECRET`, ganchos de prueba, CORS, carpetas escribibles, conexión y versión de MySQL/MariaDB, migraciones pendientes, triggers, cuentas, participantes, **que exista una cuenta y un participante del rol `cuentas_por_pagar`** (si falta alguno, `[AVISO]`), `url_base`, dominios permitidos, correos en cola, rutas, planificador y (con `--smtp`) una prueba de solo lectura del servidor de correo: conecta, negocia el cifrado e inicia sesión, pero **no envía ningún correo**. Una línea por revisión: `[OK]`, `[AVISO]`, `[FALLO]`; código de salida 1 si hay algún `[FALLO]`. **No debe haber `[FALLO]` antes de abrir la plataforma a usuarios.**

---

## 12. Compilar y subir la aplicación (frontend)

Se hace en **su computadora** (Node 18+), dentro de `quasar-app/`:

```bash
cd quasar-app
npm ci
VITE_API_URL=/api npm run build          # genera dist/spa
```
En **Windows PowerShell**: `$env:VITE_API_URL='/api'; npm run build`. También puede copiar `.env.example` a `.env` (ya trae `VITE_API_URL=/api`) y correr `npm run build`.

- `VITE_API_URL` se **incrusta al compilar**: si cambia, hay que volver a compilar.
- **No** defina `VITE_ALLOW_DEMO` en producción (activaría el modo demo con usuarios de prueba).
- Un build sin `VITE_API_URL` **no deja iniciar sesión** («La aplicación no está configurada»).
- Si la app va en una subcarpeta (`https://empresa.mx/inventarios/`): compile también con `PUBLIC_PATH=/inventarios/` y ajuste en el `.htaccess` la línea `RewriteRule ^api(/|$)` a `^inventarios/api(/|$)`.

Subida:
- [ ] Suba **el contenido** de `quasar-app/dist/spa/` (no la carpeta) a `public_html/`: `index.html`, `assets/`, `favicon.svg` y **`.htaccess`** (oculto; sin él, entrar directo a `/sistemas` o a una liga de correo da 404).
- [ ] **No pise** la carpeta `public_html/api/` del paso 4.2 (suba el contenido encima, no la reemplace).
- [ ] Abra `https://DOMINIO/login`: debe verse la pantalla de acceso.

El `.htaccess` de la app ya excluye `/api/*` de su reescritura; la API tiene el suyo. Síntoma de que la SPA «se comió» la API: la app dice «La API devolvió una respuesta inesperada (no es JSON)».

---

## 13. HTTPS y forzar HTTPS

- [ ] hPanel → **Seguridad → SSL** → instalar el certificado gratuito para el (sub)dominio y activar **Forzar HTTPS**.
- [ ] Si no usa la opción de hPanel: en `public_html/.htaccess` quite el `#` del bloque «HTTPS obligatorio» (3 líneas ya marcadas).
- [ ] **También en la API:** `public_html/api/.htaccess` tiene un bloque igual, comentado. Compruebe desde su computadora: `curl -I http://DOMINIO/api/salud`. Debe responder **301** hacia `https://…`. Si responde `200`, quite el `#` de ese bloque.
- [ ] `curl -sI https://DOMINIO/api/salud` debe incluir `Strict-Transport-Security` (la API lo envía solo cuando la conexión es HTTPS).

---

## 14. Respaldos

**Es una aplicación de control: sin respaldos no debe operar.**

### 14.1 Qué cubre Hostinger y qué no
Los planes compartidos hacen respaldos automáticos (diarios o semanales según el plan) y permiten restaurar desde hPanel → **Archivos → Respaldos**. **Verifique en su plan** la frecuencia y cuántos días se conservan, y no dependa solo de eso: están en la misma cuenta, tienen retención limitada y no hay garantía de que incluyan carpetas fuera de `public_html` (`dga-backend/storage`). Haga **también** sus propios respaldos y guarde una copia **fuera** del hosting (una vez por semana como mínimo).

### 14.2 Qué respaldar
1. **La base de datos** (lo más importante: inventario, compras, bitácora, usuarios).
2. **`dga-backend/storage/app/dga/files/`** (fotos, facturas y responsivas subidas) — o la carpeta de `DGA_STORAGE_RUTA` si la cambió.
3. **`dga-backend/.env`** (guárdelo en un lugar privado; contiene secretos).

### 14.3 `mysqldump` periódico
Cree la carpeta `/home/USUARIO/dga-backups/` (fuera de `public_html`) y un archivo `/home/USUARIO/.dga-mysql.cnf` con permisos `600` (así la contraseña no aparece en el comando):
```
[client]
host=localhost
user=USUARIO_BD
password=CONTRASEÑA_BD
```
Cron diario (p. ej. a las 03:00), un archivo por día de la semana (se sobrescribe a los 7 días). **En cron los `%` se escriben `\%`**:
```
0 3 * * *  /usr/bin/mysqldump --defaults-extra-file=/home/USUARIO/.dga-mysql.cnf --single-transaction --routines --triggers --no-tablespaces --default-character-set=utf8mb4 NOMBRE_BD | gzip > /home/USUARIO/dga-backups/dga-bd-$(date +\%u).sql.gz
```
Archivos subidos (semanal, domingo 03:30):
```
30 3 * * 0  tar -czf /home/USUARIO/dga-backups/dga-storage.tar.gz -C /home/USUARIO/dga-backend storage/app/dga/files
```
Descargue los `.gz` de forma periódica. Alternativa manual: phpMyAdmin → base → **Exportar** (método rápido, formato SQL).

### 14.4 Probar una restauración (hágalo UNA vez antes de operar, y cada cierto tiempo)
Un respaldo que nunca se restauró no es un respaldo. **Nunca restaure sobre la base de producción para probar**: use una base nueva vacía.
1. [ ] hPanel → crear una segunda base (`u123456789_dgatest`) con su usuario (o ampliar el permiso del usuario actual a esa base).
2. [ ] Restaurar: `gunzip -c dga-bd-1.sql.gz | mysql -u USUARIO_BD -p u123456789_dgatest` (o phpMyAdmin → la base de prueba → Importar; acepta `.sql.gz`).
3. [ ] Comparar: conteos (`SELECT COUNT(*) FROM profiles / cmp_participantes / inv_bitacora`), triggers (`SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema = DATABASE();` → 50 si se instalaron) y `migrations`.
4. [ ] Para probar con la API, use otro `.env` (`PHP artisan dga:diagnostico --env=prueba` carga `.env.prueba` si existe) apuntando a la base de prueba.
5. [ ] Cuando termine, elimine la base de prueba desde hPanel.

> Los triggers del volcado llevan `DEFINER=` del usuario original: restaure con el mismo usuario de base. Si en el hosting no se permiten triggers, la restauración se detendrá en ellos (error 1419): importe un volcado hecho con `--skip-triggers`, o use `install_sin_triggers.sql` y cargue solo los datos.
> Para **recuperar un desastre**: restaure la base y `storage/app/dga/files/`, suba `.env`, corra `PHP artisan dga:diagnostico`.
> El procedimiento de respaldo/restauración se probó en local con la versión anterior del backend (mismo esquema); con Laravel está **a repetir** en su servidor.

---

## 15. Usuarios, roles y liga con participantes

No hay registro público ni recuperación de contraseña por correo: **las cuentas con acceso las crea Desarrollo** con `php artisan dga:usuario` (por SSH, o un cron de una sola vez, ver 8.C). Usuario: 3–64 caracteres `a-z 0-9 . _ -` (minúsculas). Contraseña: 10–72 caracteres.

| Rol | Quién | Qué ve y hace (resumen) |
|---|---|---|
| `admin` | Dirección General (y Desarrollo TI) | Todo; asigna roles, topes y ligas. **No aprueba compras.** |
| `capturista` | Líder de TI | Opera el dominio **Sistemas** y administra el árbol de ubicaciones; resuelve (Devuelto / No devuelto) los equipos de TI en la baja de personal. |
| `mantenimiento` | Gerencia de Mantenimiento y sus técnicos (una cuenta por persona) | Opera el dominio **Mantenimiento**, administra el árbol de ubicaciones y, **en el Directorio, solo a los colaboradores** (personas sin roles de proceso, o solo `solicitante`). |
| `adquisiciones` | Compras | Cotiza, compara y compra; ve existencias sin costos (solo de pantalla; ver H6 en `SEGURIDAD.md`). **En el Directorio administra a los solicitantes (líderes de área) y solo a ellos.** |
| `finanzas` | Aprobadores | **Único nivel que autoriza** compras, dentro de su tope. Debe estar **ligado a un participante**. |
| `tesoreria` | Tesorería | Registra la entrega del **efectivo** (caja chica) de las compras de efectivo. Ya **no** registra transferencias ni pagos con tarjeta. |
| `cuentas_por_pagar` | Cuentas por pagar | **Rol nuevo.** Paga las compras por **transferencia o tarjeta**: ve su cola «Pagos por hacer» y registra el pago (referencia, fecha y comprobante). Da de alta y corrige proveedores del catálogo (RFC, CLABE…). No ve inventario ni cotizaciones. |
| `talento` | Recursos Humanos / Desarrollo Organizacional | Responsivas y cargos por pérdida (**solo lectura en inventario**: no marca equipos Devuelto/No devuelto); gestiona el **estado de cobro** de los cargos, confirma la baja de personal y **administra el Directorio** (menos los roles críticos y el tope). |
| `solicitante` | Cualquier área | Consulta y levanta sus solicitudes. |

Detalle completo por rol: `quasar-app/DEPLOY.md` §2 y `quasar-app/CAPACITACION.md`.

### Dos clases de «usuarios»: quién administra cada una

En esta plataforma «usuario» puede ser una de **dos cosas**; no se administran igual:

| | **(a) Personas del Directorio** (solicitantes y demás participantes) | **(b) Cuentas con acceso** (login) |
|---|---|---|
| Qué son | Fichas de `cmp_participantes`: nombre, correo, área, sucursal, puesto, roles de proceso. **Sin contraseña.** Los **líderes de área** son de esta clase: no tienen cuenta; eligen su nombre en la liga pública `/compras/nueva` (botón «Liga para solicitantes» en Compras). La lista de esa liga = participantes **activos** con rol `solicitante`. | Filas de `profiles` (usuario, contraseña con bcrypt, rol de acceso). |
| Se administran | **En la plataforma → Directorio**: alta, cambio de sucursal/área/correo/puesto, baja con motivo, reactivación e importación por CSV. | **Solo con `php artisan dga:usuario`** en el servidor: crear, cambiar rol o contraseña, desactivar, ligar a un participante. Sin pantalla, por diseño (menos superficie de escalamiento): la API a un `admin` solo le deja editar `display_name` y `participante_id`. |
| Quién | `admin`, `talento`, `capturista`; **solo sobre solicitantes** (roles exactamente `solicitante`), `adquisiciones`; y **solo sobre colaboradores** (roles `[]` o `solicitante`), `mantenimiento`. | Desarrollo de TI. |

Adquisiciones **no** puede asignar ni tocar a nadie con otro rol (infraestructura, mantenimiento, talento, auditor, ni los críticos finanzas, tesorería, cuentas por pagar, dirección, CEO y compras) ni el tope de aprobación: el servidor responde 400 «Adquisiciones solo administra a los solicitantes (líderes de área); los demás perfiles los administra Dirección, Talento o Soporte.» (`ParticipantesGuard`; matriz completa en `ARQUITECTURA.md` §9.3). Los roles críticos y el tope solo los administra `admin`.

### Cuentas recomendadas para el equipo (una por persona; no compartir cuentas)

| Quién | `--rol` | Por qué |
|---|---|---|
| Hugo Muñoz (Desarrollo TI) | `admin` | Administra todo (Directorio, Reglas, ligas, topes). Ya tiene acceso total a la base de datos: no es una exposición nueva. `admin` **no aprueba** compras. |
| Rubén Sandoval (Desarrollo Organizacional) | `talento` | Administra el Directorio, ve responsivas y cargos por pérdida; **sin acceso a finanzas**. |
| Mauricio (Adquisiciones) | `adquisiciones` | Cotiza y compra y, desde esta versión, administra solicitantes. |
| Uriel (Soporte e Infraestructura) | `capturista` | **Fase 1:** lleva el inventario de TI, asigna los equipos y administra ubicaciones. |
| Gerente de Mantenimiento y técnicos | `mantenimiento` | **Fase 1:** inventario de Mantenimiento, ubicaciones y colaboradores del Directorio. **Una cuenta por persona.** |

La hoja por perfil (qué ve y qué puede cada cuenta, con el comando de cada una) está en `../ACCESOS_POR_PERFIL.md`.

```bash
# Sin contraseñas escritas en el comando: --generar (se muestra una sola vez) o --password-env=VAR
php artisan dga:usuario crear usuario.admin   --nombre="Nombre Apellido" --rol=admin   --generar
php artisan dga:usuario crear usuario.talento --nombre="Nombre Apellido" --rol=talento --generar
php artisan dga:usuario listar            # confirmar que existe la cuenta `adquisiciones` de Mauricio; si falta:
php artisan dga:usuario crear usuario.compras --nombre="Nombre Apellido" --rol=adquisiciones --generar
```
Las contraseñas se entregan por canal privado a cada persona. **Una cuenta por persona:** compartir cuentas rompe la bitácora (no se sabría quién hizo cada cambio).

### Baja de una persona, y cambio de sucursal
1. [ ] **Baja:** Directorio → «Desactivar» a la persona con **motivo** (deja de aparecer en la liga pública; nada se borra). **Si tiene equipos a su nombre** se abre el asistente «Baja de personal»: el custodio marca cada equipo **Devuelto** o **No devuelto** (cargo por pérdida) y, cuando todos están resueltos, se confirma la baja. El servidor **no deja** desactivar a una persona con equipos sin devolución ni cargo (tampoco a `admin`).
2. [ ] Si **tenía una cuenta con acceso:** `php artisan dga:usuario listar` para encontrarla y `php artisan dga:usuario desactivar USUARIO` (las sesiones abiertas dejan de valer al instante). Este comando **solo advierte** si la persona ligada a la cuenta aún tiene equipos sin devolver: desactivar la cuenta **no** da de baja a la persona ni resuelve sus equipos.
3. [ ] Si tenía un **rol crítico** (Finanzas, Tesorería, Cuentas por pagar, Dirección, Compras): solo `admin` puede darla de baja; **asegure que quede otro titular activo** (la pantalla avisa; para Finanzas debe quedar al menos un aprobador activo sin tope o con tope suficiente; Cuentas por pagar necesita participante activo **y** cuenta). Después `php artisan dga:diagnostico`.
4. [ ] **Cambio de sucursal:** Directorio → «Editar» → cambiar la sucursal/ubicación → guardar (queda en la bitácora).
5. [ ] **Reactivar:** Directorio → «Reactivar» (y `php artisan dga:usuario activar USUARIO` si tenía cuenta).

### Comandos de `dga:usuario`
(Desde `~/dga-backend`, con `PHP` 8.3.)

```bash
# Crear (genera la contraseña y la muestra una vez)
PHP artisan dga:usuario crear usuario1 --nombre="Nombre del usuario" --rol=capturista --generar
# Crear una cuenta de Finanzas ya ligada a su participante
PHP artisan dga:usuario crear finanzas1 --nombre="Aprobador Finanzas 1" --rol=finanzas --participante=fin-aprobador-1 --generar
# Contraseña elegida por usted, sin dejarla en el historial
DGA_PW='Una-clave-larga-123' PHP artisan dga:usuario crear mantenimiento --nombre="Gerente de Mantenimiento" --rol=mantenimiento --password-env=DGA_PW
PHP artisan dga:usuario rol usuario1 capturista            # cambia el rol (cierra sus sesiones abiertas)
PHP artisan dga:usuario password usuario1 --generar        # nueva contraseña (cierra sus sesiones)
PHP artisan dga:usuario desactivar usuario1                # nada se borra: se desactiva (cierra sus sesiones)   |   activar usuario1
PHP artisan dga:usuario ligar-participante finanzas1 fin-aprobador-1     # liga con el directorio
PHP artisan dga:usuario ligar-participante finanzas1 -                   # quita la liga
# Crear la cuenta de Cuentas por pagar (rol nuevo; la liga con el participante NO es obligatoria)
PHP artisan dga:usuario crear cuentas1 --nombre="Cuentas por pagar" --rol=cuentas_por_pagar --generar
PHP artisan dga:usuario listar                                           # usuario, rol, estado, participante, nombre
```
Cada alta o cambio queda en la bitácora (`USUARIO_CREADO`, `USUARIO_ROL`, `USUARIO_PASSWORD`, `USUARIO_DESACTIVADO`, `USUARIO_LIGADO`…).

### Aprobadores de Finanzas: tope y liga (importante)
1. El **tope** vive en el participante (`cmp_participantes.tope_aprobacion`; `NULL` = sin tope). Va en la semilla (paso 9) o se edita en la aplicación (*Directorio → editar persona*, solo `admin`).
2. Cree el usuario con rol `finanzas` y **ligue** a cada uno con su participante (`ligar-participante`, o `--participante=ID` al crearlo). Los `id` se ven con `SELECT id, nombre, tope_aprobacion FROM cmp_participantes WHERE activo;`.
3. **Sin la liga, un usuario `finanzas` NO puede aprobar dentro de la app** (solo con la liga del correo). Pida a cada usuario cerrar sesión y volver a entrar después de ligarse (el front guarda sus datos al iniciar sesión).
4. Con el ejemplo de la plantilla: aprobador 1 sin tope; aprobador 2 con tope de $10,000 → hasta $10,000 les llega a los dos (basta uno); de más de $10,000, solo al primero.

- [ ] Crear: admin (Dirección), capturista (TI), mantenimiento, adquisiciones, finanzas ×N (ligados), tesorería, **cuentas por pagar**, talento.
- [ ] Anotar las contraseñas generadas y entregarlas por un canal privado.
- [ ] Revisar con `PHP artisan dga:usuario listar`.

---

## 16. Actualizar a una versión nueva (sin perder datos)

**Nunca** `migrate:fresh` (está bloqueado, y borraría todo). Las migraciones ya aplicadas no se editan: los cambios llegan como migraciones **nuevas** y `migrate` solo aplica las que faltan.

1. [ ] **Respaldo** de la base y de `storage/app/dga/files/` (paso 14).
2. [ ] Suba los archivos nuevos de `app/`, `bootstrap/` (no sobrescriba `bootstrap/cache/` con archivos viejos), `config/`, `database/`, `routes/` y `artisan` a `dga-backend/` (reemplazando). Si cambió `composer.lock`, actualice también `vendor/` (paso 4.3). **No sobrescriba `.env` ni borre `storage/`.** Si el paquete trae un `public/index.php` nuevo, reemplace `public_html/api/index.php` (conserve `root.local.php`).
3. [ ] Compare `.env.example` con su `.env` por si hay **variables nuevas**.
4. [ ] **Migraciones nuevas:** `PHP artisan migrate --pretend` (ver qué haría) y luego `PHP artisan migrate --force` (o un cron de una sola vez, 8.C). Si no hay SSH y el paquete trae instaladores nuevos, **no los reimporte sobre una base con datos**: use el cron de una sola vez con `migrate --force`.
5. [ ] Si usó `config:cache`: `PHP artisan config:clear`. Si el servidor parece seguir con el código viejo, espere unos minutos (caché de PHP) o reinicie PHP desde hPanel.
6. [ ] Compile la app (`VITE_API_URL=/api npm run build`) y suba **todo** el contenido de `dist/spa/` (los archivos de `assets/` cambian de nombre; borrar los viejos es opcional).
7. [ ] `PHP artisan dga:diagnostico` y la lista de verificación (paso 17).
8. [ ] Los usuarios con sesión abierta siguen sin problema; si cambia `DGA_JWT_SECRET`, todos tendrán que volver a entrar.

### 16.1 Si ya tenía instalada una versión SIN el catálogo de proveedores (`m202` y `m203`)

Esta versión agrega dos migraciones (`m202_compras_proveedores` y `m203_compras_proveedores_triggers`). Con la base ya en uso:
1. [ ] **Respaldo antes de migrar** (paso 14): `m202` modifica tablas con datos (`cmp_requisiciones`, `cmp_dinero`, `profiles`, `cmp_participantes`) y crea `cmp_proveedores`. **No** reimporte `install_completo.sql` sobre esta base: use `PHP artisan migrate --pretend` y `PHP artisan migrate --force` (o el cron de una sola vez, 8.C).
2. [ ] Si el hosting no permite triggers, `m203` se omite y se registra como aplicada (igual que `m004` y `m201`); el trigger `trg_bd_cmp_proveedores` se instala después con `PHP artisan dga:triggers` (o `install_solo_triggers.sql`).
3. [ ] **Crear el usuario del rol nuevo** (`PHP artisan dga:usuario crear cuentas1 --nombre="Cuentas por pagar" --rol=cuentas_por_pagar --generar`; contraseña por canal privado) y **cargar su participante** con su **correo real** (paso 9; el id de la plantilla es `cuentas-por-pagar-1`). Después `PHP artisan dga:diagnostico`: ya no debe avisar «Cuentas por pagar incompleto».
4. [ ] Compilar y subir el front completo (`dist/spa/`), porque el menú «Proveedores», la pestaña de autorización y la cola de Cuentas por pagar viven ahí.
5. [ ] Qué esperar con los datos existentes:
   - Las requisiciones anteriores quedan con `proveedor_id` vacío. Las que **sigan en cotización** deberán registrar proveedor antes de pedir la autorización; las que **ya estaban en autorización** no se bloquean.
   - Las compras por **transferencia** que estuvieran autorizadas y sin pago las registra ahora **Cuentas por pagar** (Tesorería ya no registra transferencias ni tarjeta). Los movimientos de transferencia anteriores conservan su referencia en `folio_caja_chica` y la pantalla los muestra igual.
   - Pendiente de confirmar con Finanzas (`LEEME_PRIMERO.md`): si Tesorería debe poder registrar también transferencias excepcionales.

### 16.2 Si ya tenía instalada una versión SIN las reglas de cotización (`m204` y `m205`)

Esta versión agrega dos migraciones: `m204_compras_compra_menor` (**compra menor** a $100 sin cotización, solo registro) y `m205_compras_tres_cotizaciones` (regla por monto: 1 cotización bajo $1,000; 3 cotizaciones de proveedores distintos desde $1,000, salvo excepción documentada). Es decisión de Desarrollo Organizacional para Finanzas/Dirección. `m205` **reemplaza** el «mínimo una cotización» que dejó `m204`. Con la base ya en uso:
1. [ ] **Respaldo antes de migrar** (paso 14). **No** reimporte `install_completo.sql` sobre una base ya instalada: los `ALTER` (`cmp_cotizaciones.es_registro`, `cmp_requisiciones.excepcion_tipo` y `excepcion_instruida_por`) no se pueden repetir. Use `PHP artisan migrate --pretend` (verá los `ALTER`, los `UPDATE` y un `INSERT`) y `PHP artisan migrate --force` (o el cron de una sola vez, 8.C). Si ya traía `m203`, se aplican `m204` y `m205`.
2. [ ] Qué hace con los datos: agrega la columna `es_registro` (las cotizaciones existentes quedan en 0, es decir, normales) y las columnas de excepción (las requisiciones existentes quedan sin excepción); deja `cotizaciones_minimas` en **3** y `umbral_cotizacion_simple` en **1000** **solo si todavía valen los valores de fábrica anteriores** (si Finanzas ya los cambió, no los toca); actualiza sus descripciones; y agrega `umbral_sin_cotizacion` = 100 (si ya existiera, no lo pisa). Nada se borra. `m204` y `m205` **no** son archivos de triggers: se aplican igual aunque el hosting no permita triggers.
3. [ ] Verifique: `SELECT clave, valor FROM cmp_config WHERE clave IN ('cotizaciones_minimas','umbral_cotizacion_simple','umbral_sin_cotizacion');` → `3`, `1000` y `100` (o el valor que Finanzas haya fijado antes); `SELECT COUNT(*) FROM cmp_config;` → 18; `SELECT migration FROM migrations;` → 12 filas.
4. [ ] Compilar y subir el front completo (`dist/spa/`): el formulario de compra menor, el bloque «Excepción de cotizaciones», la leyenda para Finanzas y los campos de *Reglas* viven ahí.
5. [ ] Las requisiciones que ya estaban en cotización o en autorización no cambian: la regla de cotizaciones solo se evalúa al **pedir una autorización nueva**. Las compras de $1,000 o más que sigan en cotización necesitarán 3 cotizaciones de proveedores distintos o una excepción documentada.
6. [ ] Dirección empezará a recibir el aviso «Para tu conocimiento: excepción de cotizaciones…» (sin botones). Confirme que el directorio tiene un participante activo con rol `direccion` y correo real dentro de `correo_dominios_permitidos`.

### 16.3 Si ya tenía instalada la versión con `m204` pero SIN las tres cotizaciones (`m205`)

Solo se aplica `m205_compras_tres_cotizaciones`. Mismos pasos que 16.2 (respaldo; **no** reimportar el instalador; `migrate --pretend` y `migrate --force`; front completo). Verifique: `cotizaciones_minimas` → `3` y `umbral_cotizacion_simple` → `1000` (si seguían en `1` y `2000`; un valor ya cambiado por Finanzas no se pisa), `SHOW COLUMNS FROM cmp_requisiciones LIKE 'excepcion%';` → `excepcion_cotizaciones`, `excepcion_tipo`, `excepcion_instruida_por`, y 12 filas en `migrations`.

---

### 16.4 Si ya tenía instalada una versión SIN la administración de solicitantes por Adquisiciones (Directorio) — **sin migración nueva**

Esta actualización cambia **código y pantalla**, no la base: en esa versión seguían **12 migraciones** (la última, `m205`; hoy son 15 por la Fase 1, §16.5). Cambia la política de `cmp_participantes` (ahora `adquisiciones` puede insertar y actualizar), el guard `ParticipantesGuard` y el Directorio de la app (`access.js`, `DirectorioTab.vue`, `ParticipanteModal.vue`, `ImportarCsvModal.vue`). Quien ya podía administrar el Directorio (`admin`, `talento`, `capturista`) no cambia.
1. [ ] **Respaldo** de la base y de `storage/app/dga/files/` (paso 14).
2. [ ] Suba la versión nueva de `app/`, `bootstrap/` (sin pisar `bootstrap/cache/`), `config/`, `database/`, `routes/` y `artisan` a `dga-backend/`. **No sobrescriba `.env` ni `storage/`.** (Pasos 2 y 3 de este §16.)
3. [ ] `php artisan migrate --force` por si alguna migración faltara (debe decir «Nothing to migrate» si ya está al día). **No** reimporte `install_completo.sql` sobre esta base.
4. [ ] Compile y suba la SPA completa: `VITE_API_URL=/api npm run build` y todo el contenido de `dist/spa/` a `public_html/` (con su `.htaccess`).
5. [ ] Si usó `config:cache`: `php artisan config:clear` (la política vive en `config/dga_politicas.php`). Si el servidor parece seguir con el código viejo, espere unos minutos o reinicie PHP desde hPanel.
6. [ ] **Cree las cuentas del equipo** (§15, «Cuentas recomendadas»): Hugo `admin`, Rubén `talento`; confirme la de Mauricio (`adquisiciones`) con `php artisan dga:usuario listar`.
7. [ ] **Ajuste `correo_dominios_permitidos`** para que los líderes reciban sus avisos (abajo) y compruebe con `php artisan dga:diagnostico`.
8. [ ] **Cargue a los líderes** (Directorio → «Importar CSV» → «Descargar plantilla CSV»; columnas `nombre,correo,area,sucursal,puesto,roles`; `sucursal` con el nombre del catálogo de ubicaciones). El archivo lo envía Rubén por canal privado (no por correo abierto ni repositorio).
9. [ ] **Pruebe:** con la cuenta de Adquisiciones, dar de alta un solicitante de prueba (aparece en `/compras/nueva`) y comprobar que **no** puede editar a una persona de Finanzas (aparece en solo lectura; por la API sería 400); un líder nuevo ve su nombre en la liga y, al enviar una requisición, recibe el correo de confirmación.

**La lista de destinos de correo (`cmp_config.correo_dominios_permitidos`).** El emisor **solo envía** a las direcciones o dominios de esa lista (`Emisor::permitido`): una entrada **con «@» en medio** (`persona@ejemplo.mx`) es una dirección exacta; `ejemplo.mx` o `@ejemplo.mx` cubre **todo ese dominio, sin subdominios** (no cubre `mail.ejemplo.mx`). Un líder que no esté cubierto **sí queda registrado** y su solicitud **sí se crea**, pero **no recibe ningún aviso** (su correo queda en estado `error` con «Destinatario fuera de la lista de dominios permitidos.»). La lista **no se edita desde la pantalla** (*Directorio → Reglas* no la muestra); la edita Desarrollo por SQL (phpMyAdmin) o por la API como `admin`. **Conserve las entradas actuales:**
```sql
SELECT valor FROM cmp_config WHERE clave = 'correo_dominios_permitidos';            -- anote lo que hay
-- (A) agregar un dominio SIN tocar lo ya existente:
UPDATE cmp_config SET valor = JSON_ARRAY_APPEND(valor, '$', 'ejemplo.mx') WHERE clave = 'correo_dominios_permitidos';
-- (B) o reescribir la lista completa (incluya TODO lo que ya había; el UPDATE reemplaza el arreglo entero):
UPDATE cmp_config SET valor = JSON_ARRAY('direccion.actual@ejemplo.mx', 'ejemplo.mx')   WHERE clave = 'correo_dominios_permitidos';
-- (C) si la fila no existiera (no debería: la crea m003):
INSERT INTO cmp_config (clave, valor, descripcion) VALUES ('correo_dominios_permitidos', JSON_ARRAY('ejemplo.mx'), 'Dominios o correos a los que el emisor SÍ puede enviar.')
  ON DUPLICATE KEY UPDATE valor = VALUES(valor);
SELECT valor FROM cmp_config WHERE clave = 'correo_dominios_permitidos';            -- comprobar
```
Después: `php artisan dga:diagnostico` (confirma que la lista **no está vacía** y cuántas entradas tiene; **no** muestra cuáles ni si un líder concreto está cubierto) y `php artisan dga:enviar-correos --dry-run` (muestra qué se enviaría y qué se bloquearía, sin enviar ni modificar nada). Para ver si a alguien le llegó o se bloqueó: `SELECT para_correo, tipo, estado, error FROM cmp_notificaciones WHERE tipo = 'confirmacion_solicitante' ORDER BY created_at DESC LIMIT 20;`. Un cambio por SQL **no queda en la bitácora de la plataforma**: anótelo.

**Recomendación (decisión de Rubén y Hugo):** agregar los **dominios completos de la empresa** para que los líderes con correo corporativo funcionen sin tocar la lista con cada alta. **Contrapartida:** cualquier dirección de ese dominio, presente o futura, podría recibir avisos. Si se prefiere más control, agregue solo las direcciones exactas de cada líder.

### 16.5 Pasar a la Fase 1 «solo inventario» (migraciones `m103`, `m104` y `m105` + interruptor de Compras)

Qué trae esta versión: árbol de ubicaciones, responsable ligado al Directorio, baja de personal con equipos y cargos por pérdida, Mantenimiento administra colaboradores en el Directorio y el interruptor `DGA_MODULO_COMPRAS` (diseño: `ARQUITECTURA.md` §9.4 a §9.6). **Se suman 3 migraciones (15 en total)** que por la fecha de su archivo se aplican **después de `m205`**; no hay tablas ni triggers nuevos (siguen 42 y 50) y `cmp_config` pasa a **20 claves**. Las 29 ubicaciones existentes quedan como raíces del árbol; los equipos y responsivas existentes quedan con `responsable_id` vacío (texto «legado» válido hasta vincularlos).

1. [ ] **Respaldo** de la base y de `storage/app/dga/files/` (paso 14). Esta versión altera tablas existentes: no se hace sin respaldo.
2. [ ] Suba la versión nueva de `app/`, `bootstrap/` (sin pisar `bootstrap/cache/`), `config/`, `database/`, `routes/` y `artisan` a `dga-backend/`. **No sobrescriba `.env` ni `storage/`** (pasos 2 y 3 de este §16).
3. [ ] **Receta de variables.** En el `.env` agregue `DGA_MODULO_COMPRAS=false` (la línea ya viene documentada en `.env.example`; **no** copie el `.env.example` encima del `.env`). Es la única variable nueva. Revise de paso que `DGA_SMTP_REDIRIGIR_A` esté vacío en producción.
4. [ ] `php artisan migrate --pretend` (opcional: ver las sentencias) y **`php artisan migrate --force`**: aplica solo `m103`, `m104` y `m105`. **No** reimporte `install_completo.sql` sobre una base ya instalada (sus `ALTER` no se pueden repetir; los `install_*.sql` ya vienen regenerados y sirven solo para instalaciones nuevas). Sin SSH: cron de una sola vez (8.C).
5. [ ] `php artisan config:clear` (para que la variable surta efecto, también si alguna vez usó `config:cache`).
6. [ ] Compile y suba la SPA completa (paso 12): en **PowerShell** `$env:VITE_API_URL='/api'; npm run build` (**no** en Git Bash: convierte `/api` en una ruta de Windows) y suba **todo** el contenido de `dist/spa/` a `public_html/` con su `.htaccess`.
7. [ ] **Verifique el interruptor:** `https://DOMINIO/api/salud` debe responder `{"ok":true,"modulos":{"compras":false}}`; `php artisan dga:diagnostico` debe decir «Módulo de Compras Indirectas: APAGADO» y no debe haber `[FALLO]`; en la app ya no aparecen «Compras» ni «Proveedores» y `/compras/nueva` dice «Este módulo no está activo». Una RPC `cmp_*` (por ejemplo `cmp_directorio_publico`) responde **503** `modulo_inactivo`. El Directorio, el inventario y el login siguen funcionando.
8. [ ] **Cree las cuentas** del equipo (§15 y `../ACCESOS_POR_PERFIL.md`): `admin`, `capturista` (Uriel), `mantenimiento` (una por persona), `talento` y `adquisiciones`.
9. [ ] **Revise `correo_dominios_permitidos`** (§16.4): el aviso de baja con equipos no devueltos solo llega a quien esa lista cubra. Debe haber participantes **activos** con rol `talento` y `direccion` con su correo; `dga:diagnostico` cuenta los destinatarios.
10. [ ] **Cargue a los líderes y colaboradores** por CSV (Directorio → «Importar CSV» → «Descargar plantilla CSV»; `sucursal` con el nombre del catálogo de ubicaciones, tal cual). Las personas deben existir en el Directorio **antes** de asignarles equipos.
11. [ ] **Pruebe** (resumen; la lista completa está en el §17): crear ubicaciones hijas, asignar un equipo a una persona del Directorio, intentar dar de baja a esa persona (se rechaza), marcar el equipo «No devuelto» y ver el cargo y el correo `aviso_baja_equipos_no_devueltos` (con `DGA_SMTP_REDIRIGIR_A` apuntando a una dirección interna de TI en la instalación de prueba).

**Cómo volver a encender Compras** (más adelante, después de hablarlo con Finanzas y Dirección): en el `.env`, `DGA_MODULO_COMPRAS=true` → `php artisan config:clear`. **No hay migración ni hay que recompilar la app** (esta lee `/api/salud` al arrancar; basta recargar la página). Verifique con `/api/salud` y `dga:diagnostico` («ACTIVO»). Con Compras encendido hay que haber hecho lo que Compras necesita (topes y ligas de Finanzas, participante y cuenta de Cuentas por pagar, `correo_dominios_permitidos`; §15 y §16.2), porque mientras estuvo apagado nada de eso se revisó. La trazabilidad de las compras hechas mientras estuvo apagado **no existe en la plataforma** (vive en la Hoja de Finanzas).

**Cómo volver a la versión anterior (si algo sale mal).** Restaure el respaldo del paso 1 (base y archivos) y el código anterior. Las migraciones no tienen reversa por diseño (`migrate:rollback` está bloqueado) y `m103`–`m105` agregan columnas: **no intente quitarlas a mano**; restaure el respaldo.

---

## 17. Listas de verificación

### Fase 1 — Instalación de PRUEBA (obligatoria antes de producción)
El backend se probó con pruebas automáticas contra PHP 8.3 y MySQL 8.0 en una computadora, **pero nunca se ha corrido en un Hostinger real**. Esta fase es para eso.
- [ ] **Subdominio de prueba** y **base de datos de prueba** (distinta de la de producción) en Hostinger.
- [ ] PHP **8.3** elegido en hPanel y extensiones revisadas; `PHP -v` de la consola = 8.3.
- [ ] Aplicación subida **fuera** de `public_html` (pasos 4.1 y 4.3), puerta en `public_html/api/` (4.2), `.env` creado con `DGA_JWT_SECRET` y `APP_KEY` generados (paso 5), `DGA_SMTP_REDIRIGIR_A` apuntando a una dirección interna de TI.
- [ ] Tablas creadas por la ruta que aplique: SSH (8.A), phpMyAdmin (8.B) o cron de una sola vez (8.C). Si el hosting no permite triggers: 8.D.
- [ ] `PHP artisan dga:diagnostico --smtp`: sin `[FALLO]`.
- [ ] Un usuario por cada rol de prueba (`dga:usuario crear …`): `admin`, `capturista`, `mantenimiento`, `adquisiciones`, `finanzas`, `tesoreria`, `cuentas_por_pagar`, `talento`, `solicitante`.
- [ ] Plantilla `semilla_participantes.ejemplo.sql` cargada (correos `@ejemplo.mx`) y usuarios `finanzas` ligados a sus participantes.
- [ ] Aplicación compilada con `VITE_API_URL=/api` y subida a `public_html/` con su `.htaccess`.
- [ ] Cron cada minuto (`schedule:run`) con la ruta de PHP 8.3 que corresponda.
- [ ] **Fase 1 «solo inventario»:** `DGA_MODULO_COMPRAS=false` + `php artisan config:clear` (§16.5): `/api/salud` → `{"ok":true,"modulos":{"compras":false}}` y `dga:diagnostico` → «APAGADO». **Con el interruptor apagado se omiten las pruebas de Compras de esta lista** (responden 503); para probar Compras, deje la instalación de prueba con `true`.
- [ ] Lista de verificación post-despliegue (abajo) y el *smoke test* funcional (`quasar-app/DEPLOY.md` §6), más estas pruebas del negocio:
  - [ ] **Inventario (Fase 1):** (a) árbol de ubicaciones: crear hijos (piso, bodega), rechazo de nombre repetido entre hermanos, de ciclo y de baja con equipos adentro, y el QR público con la ruta completa y sin costos; (b) asignar un equipo a una persona **activa** del Directorio y vincular uno «legado»; (c) **baja de personal:** el servidor rechaza desactivar a quien tiene equipos sin devolución ni cargo (también como `admin`); «No devuelto» genera el cargo `pendiente` y **un** correo `aviso_baja_equipos_no_devueltos` a `talento` y `direccion`; `talento` no tiene botones Devuelto/No devuelto pero sí «Confirmar baja» y el estado de cobro (`condonado` y `recuperado` piden motivo); (d) `mantenimiento` administra colaboradores en el Directorio y **no** a quien tenga otro rol.
  - [ ] Cada rol ve solo su menú e Inicio.
  - [ ] Requisición pública `/compras/nueva` → cotizar (hoja comparativa) → **registrar al proveedor elegido en el catálogo** → autorizar: hasta $10,000 la reciben los dos aprobadores de la plantilla (basta uno); de más de $10,000 solo el primero; de más de $50,000 Dirección recibe además un aviso informativo (no aprueba) → fondeo → compra con comprobante → recepción → stock.
  - [ ] **Catálogo y ruteo de pagos:** (a) Adquisiciones **no puede** pedir la autorización sin proveedor registrado (mensaje «Registra al proveedor elegido en el catálogo…»); (b) una CLABE o un RFC con formato inválido se rechazan; (c) una compra de **remisión (efectivo)** llega a Tesorería y una de **factura por transferencia o tarjeta** a Cuentas por pagar (avisos `tesoreria_fondos` / `pago_pendiente` en `cmp_notificaciones`); (d) Cuentas por pagar registra el pago con referencia (en tarjeta, solo 4 dígitos) y comprobante, y Tesorería **no puede** registrarlo; (e) la liga pública de aprobación muestra el proveedor **sin CLABE ni dirección**; (f) `DELETE` sobre `cmp_proveedores` da 405 y alerta a Dirección.
  - [ ] **Reglas de cotización:** (a) con $999.99 y **una** cotización la compra se envía a autorización; con $1,000.00 y una sola cotización **se rechaza** («Para compras de $1,000 o más se requieren 3 cotizaciones de proveedores distintos (hay 1)…»); con 3 cotizaciones completas de 3 proveedores distintos pasa (el mismo proveedor escrito con otras mayúsculas, acentos o espacios cuenta como uno); (a2) con $1,000 o más y **una** cotización, pasa si se documenta una excepción (producto especializado, adjudicación directa instruida por CEO o DGA, o urgencia) con justificación de 15 caracteres o más; sin justificación o sin «instruida por» se rechaza; la excepción ya no se puede cambiar después de pedir la autorización; Finanzas ve la leyenda «Excepción de cotizaciones: …», el solicitante no ve nada, y el rol `direccion` recibe el aviso «Para tu conocimiento: excepción de cotizaciones…» (sin liga ni botones, una sola vez por envío; con 3 cotizaciones o bajo $1,000 no se envía); (b) una compra **menor a $100** se captura como *registro de compra menor* (proveedor y precio de cada partida), Finanzas la ve con la leyenda «Compra menor (menos de $100): sin cotización, solo registro» y se autoriza normal; (c) con $100.00 o más el registro se rechaza («Una compra menor (solo registro) aplica únicamente por debajo de $100; …»); (d) un registro no se mezcla con cotizaciones completas activas.
  - [ ] Un usuario `finanzas` ligado al aprobador con tope bajo **no** ve botones de decisión en una compra de $61,000 y **sí** en una de $8,000; el rol `admin` no puede aprobar.
  - [ ] **Directorio:** con la cuenta `adquisiciones` se da de alta un solicitante de prueba (aparece en `/compras/nueva`), se le cambia la sucursal, se desactiva con motivo y se reactiva; **no** puede editar a una persona de Finanzas, de Mantenimiento ni de Talento, ni asignar otro rol ni un tope (400 «Adquisiciones solo administra a los solicitantes…»); `admin`, `talento` y `capturista` siguen administrando como antes.
  - [ ] Un intento de borrar (`DELETE` con una sesión) **no borra** (405) y deja `intento_borrado` en la Bitácora y una alerta para Dirección.
  - [ ] Un usuario sin sesión **no** puede leer `inv_equipos`, `cmp_requisiciones`, `cmp_tokens`, `cmp_notificaciones` por la API.
  - [ ] Los correos llegan (con `DGA_SMTP_REDIRIGIR_A` apuntando a una dirección interna de TI, no a los usuarios finales).
  - [ ] `/app`, `/config`, `/storage`, `/database`, `/.env` **no** exponen contenido desde internet; subir una foto la deja en `storage/` (fuera de `public_html`).
- [ ] Anotar cualquier error y mandarlo a quien desarrolla (mensaje exacto, paso de la guía y la línea de `storage/logs/app-AAAA-MM-DD.log`).

### Lista de verificación post-despliegue
Los comandos `curl` se corren desde su computadora (cambie `DOMINIO`).

**Infraestructura**
- [ ] `curl -s https://DOMINIO/api/salud` → `{"ok":true}`.
- [ ] **HTTPS:** `curl -I http://DOMINIO/` → 301 a `https://`; `curl -I http://DOMINIO/api/salud` → 301 a `https://`.
- [ ] **Cabeceras:** `curl -sI https://DOMINIO/api/salud` muestra `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Content-Security-Policy`, `Cache-Control: no-store` y `Strict-Transport-Security`; **no** aparece `X-Powered-By`.
- [ ] **Nada privado se sirve.** Pruebe estas URL (ninguna debe mostrar código PHP, secretos ni listados):
  - `https://DOMINIO/api/root.local.php`, `/api/.user.ini`, `/api/.htaccess`, `/api/artisan` → **403** (o 404).
  - `https://DOMINIO/.env`, `/app/Dga/Config.php`, `/config/dga.php`, `/storage/logs/`, `/database/install_completo.sql` → **403/404**, o la pantalla de la aplicación (la SPA contesta `200` con su página para cualquier ruta que no existe; lo que NO debe pasar es que se descargue o se vea contenido del backend). Si `dga-backend` está fuera de `public_html`, esas rutas ni existen.
  - `curl -s https://DOMINIO/.env | grep -c "DGA_JWT_SECRET\|APP_KEY"` → `0`.
- [ ] `PHP artisan dga:diagnostico --smtp` sin `[FALLO]`.

**Aplicación**
- [ ] **Login** de cada rol creado; un rol ve solo su menú; contraseña mala muestra error genérico, y 5 fallos seguidos bloquean temporalmente.
- [ ] **Requisición pública:** `https://DOMINIO/compras/nueva` sin sesión: el solicitante se elige del directorio; al enviar, aparece el folio y la requisición en la bandeja de Adquisiciones.
- [ ] **Aprobación por liga:** cotizar, enviar a autorización; los aprobadores elegibles por tope reciben el correo con liga; aprobar con una liga funciona **una sola vez**. Un `finanzas` ligado a un aprobador con tope bajo **no** ve botones de decisión en una compra grande y **sí** en una pequeña; `admin` no puede aprobar.
- [ ] **Correo real de prueba:** con `DGA_SMTP_REDIRIGIR_A` en su correo, enviar una requisición a autorización y confirmar que llega (y no cae en spam). Luego **vaciar `DGA_SMTP_REDIRIGIR_A`**. Verifique `correo_dominios_permitidos` y `url_base` (las ligas del correo abren la aplicación).
- [ ] **Subida de archivo:** subir una foto a un equipo; la URL guardada empieza con `https://DOMINIO/api/storage/…` y se abre; el archivo aparece en `dga-backend/storage/app/dga/files/` y **no** en `public_html`. Probar uno grande (~9 MB): si da `413`, ver 4.5.
- [ ] **Cron corriendo:** crear una requisición y ver que el correo pasa de `pendiente` a `enviado` en ~1 minuto (`SELECT tipo, estado, para_correo, intentos FROM cmp_notificaciones ORDER BY created_at DESC LIMIT 5;`).
- [ ] **Intento de borrado con alerta (nada se borra):** con una sesión de `admin`:
  ```bash
  TOKEN=$(curl -s -X POST https://DOMINIO/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"SU-CLAVE"}' | sed 's/.*"access_token":"\([^"]*\)".*/\1/')
  curl -i -X DELETE "https://DOMINIO/api/rest/inv_ubicaciones?id=eq.cualquier-id" -H "Authorization: Bearer $TOKEN"
  ```
  Debe dar **405** («No se permite borrar registros…»); en la aplicación (*Bitácora*) queda `intento_borrado`, y en ~1 minuto se encola un correo `alerta_seguridad` para los participantes con rol `direccion`.
- [ ] **Directorio:** `SELECT COUNT(*) FROM cmp_participantes;` > 0 y los aprobadores de Finanzas con su tope y su usuario ligado.
- [ ] **Respaldo:** primer respaldo hecho y **una restauración probada** (paso 14.4).

### Fase 2 — Producción
- [ ] Base de datos y carpeta `dga-backend` **de producción** (instalación limpia, como en la Fase 1; no reutilizar la base de pruebas). Respaldos configurados (paso 14).
- [ ] Usuarios reales y sus roles con `dga:usuario` (contraseñas con `--generar`, entregadas por canal privado). No hay 2FA: contraseñas largas y únicas, sobre todo Dirección y Finanzas.
- [ ] **Semilla real de participantes** (se entrega por separado), **tope asignado** a cada aprobador y **usuarios de Finanzas ligados** a su aprobador. Sin la liga, nadie de Finanzas puede aprobar dentro de la app (solo por la liga del correo).
- [ ] En `cmp_config`: `url_base` = dirección pública final (https, sin diagonal final), `correo_remitente_nombre`, `correo_responder_a`, `correo_dominios_permitidos` (**vacía = no se envía correo a nadie**).
- [ ] `.env` de producción: `APP_ENV=production`, `APP_DEBUG=false`, `DGA_ENTORNO=produccion`, `DGA_CORS_ORIGENES` solo el dominio (o vacío), `DGA_STORAGE_URL_PUBLICA=https://DOMINIO/api/storage`, `DGA_SMTP_REDIRIGIR_A` **vacío**, `DGA_TEST_PERMITIR_RELOJ=false`, `DGA_RPC_EJEMPLOS=false`, `DGA_BOOTSTRAP_EXTRA` vacío.
- [ ] Aplicación compilada con `VITE_API_URL=/api` (**sin** `VITE_ALLOW_DEMO`) y subida con su `.htaccess`.
- [ ] SSL activo y *Forzar HTTPS* (en el sitio **y** comprobar `http://DOMINIO/api/salud` → 301).
- [ ] Un envío de correo real a una dirección interna, con el cron de cada minuto corriendo.
- [ ] Cargar el **directorio** (líderes de área, custodios): Directorio → «Importar CSV» → «Descargar plantilla CSV» (§16.4, paso 8). Sin directorio, el formulario público no tiene a quién elegir.
- [ ] **Correos de los líderes:** `correo_dominios_permitidos` cubre sus direcciones o dominios (§16.4); si no, no reciben avisos.
- [ ] **Cuentas del equipo:** una por persona (Hugo `admin`, Rubén `talento`, Mauricio `adquisiciones`); no se comparten (§15).
- [ ] Carga inicial del inventario (ver `quasar-app/CAPACITACION.md` §1 y `quasar-app/IMPORTAR_COMPRAS.md`).
- [ ] Respaldos confirmados y **una restauración probada** (paso 14.4).
- [ ] Borrar del servidor la semilla real y cualquier `salida-*.txt`.

---

## 18. Errores típicos (Laravel en hosting compartido)

Primero corra **`PHP artisan dga:diagnostico --smtp`** (o su cron de una sola vez, 8.C). Después mire el registro: `dga-backend/storage/logs/app-AAAA-MM-DD.log` y el *error log* de PHP de hPanel (la respuesta al navegador oculta los detalles a propósito).

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| **500** `{"message":"Servicio no disponible: configuración incompleta."}` | Falla de arranque: `vendor/` ausente o incompleto, `.env` ilegible, `bootstrap/cache` con archivos viejos o PHP antiguo. | Revise `vendor/` (paso 4.3), `.env` (comillas, sin espacios alrededor de `=`), versión de PHP; el detalle sale en el *error log* de PHP del hosting. Borre `bootstrap/cache/*.php` (menos `.gitignore`). |
| **500** `{"message":"Servicio no disponible: no se encuentra el backend (revise root.local.php)."}` | `root.local.php` falta o su ruta es incorrecta. | Corrija la ruta (paso 4.2): debe apuntar a la carpeta que contiene `vendor/` y `bootstrap/`. |
| **500** de Laravel: «Permission denied» / «Unable to create a directory» / «file_put_contents(…/storage/…) failed» | `storage/` o `bootstrap/cache/` sin permiso de escritura, o carpetas que faltan. | Paso 6: carpetas 755 propiedad de su usuario; cree `storage/framework/{cache,sessions,views}` y `storage/logs`. |
| **500** «No application encryption key has been specified» / `dga:diagnostico` dice `APP_KEY vacía` | `APP_KEY` vacía. | Paso 5.2 (`key:generate` o pegue una llave `base64:…`). |
| **500** al iniciar sesión o en todo; `dga:diagnostico` dice `DGA_JWT_SECRET es corto…` | Secreto corto, vacío o de ejemplo (la API falla cerrado). | Paso 5.1. |
| Pantalla de texto «Composer detected issues in your platform … PHP >= 8.3.0» | El sitio corre con PHP < 8.3. | hPanel → Configuración de PHP → **8.3**. |
| Cambié `.env` y no pasa nada | Configuración en caché (`config:cache`) o caché de PHP. | `PHP artisan config:clear`; espere unos minutos o reinicie PHP. |
| Cambié la base (columna nueva) y la API no la ve | Caché del esquema (600 s) de `storage/framework/cache/dga/schema-*.json`. | Espere el TTL o borre ese archivo (o `DGA_SCHEMA_CACHE_TTL=0`). Las migraciones de esta plataforma lo hacen solas; el *Schema Builder* de Laravel no. |
| **Falta `vendor`** («Failed opening required …/vendor/autoload.php») | No se subió `vendor/`. | Paso 4.3. |
| **404** en `/api/...` o la app dice «La API devolvió una respuesta inesperada (no es JSON)» | `mod_rewrite`/`.htaccess` no se aplica, falta `public_html/api/.htaccess` (oculto), o la SPA reescribe `/api`. | Confirme que `api/.htaccess` existe; Hostinger activa `mod_rewrite` (si no, soporte). Que el `.htaccess` de `public_html` conserve `RewriteRule ^api(/|$) - [L]`. |
| **401** en todo después de iniciar sesión | El servidor no pasa la cabecera `Authorization` a PHP. | El `.htaccess` de `api/` la reenvía (`E=HTTP_AUTHORIZATION`); verifique que es el original y que no lo pisó otro. |
| **404/403** al abrir `/sistemas` o una liga de correo directamente | El `.htaccess` de la SPA no se subió. | Súbalo (oculto) junto a `index.html`. |
| **Error 1419** («You do not have the SUPER privilege and binary logging is enabled») al crear triggers (`migrate`, `dga:triggers` o importación) | El hosting compartido no permite triggers. | Es normal. `migrate` los omite solo; o `install_sin_triggers.sql` (8.D). La plataforma funciona sin ellos. `1227` es lo mismo. |
| `Access denied for user` / «could not find driver» / «No se pudo conectar» | Usuario/contraseña/BD mal escritos, usuario sin permisos sobre esa base, o falta `pdo_mysql`. | Revise el prefijo `u123456789_`, host `localhost`, `.env` y las extensiones. |
| `Nothing to migrate` pero faltan tablas | La base importada es otra, o `migrations` quedó con filas de otra base. | Revise `SELECT migration FROM migrations;` y `dga:diagnostico`. No edite `migrations` a mano salvo guía de Desarrollo. |
| `migrate` pide confirmación / «Application In Production» | `APP_ENV=production` sin `--force`. | Use `migrate --force`. |
| «This command is prohibited from running in this environment» (`migrate:fresh`, `db:wipe`…) | Bloqueado a propósito: nada se borra. | No lo use. Cree una migración nueva. |
| **Correos no salen** (`pendiente` para siempre) | El cron no corre, la ruta de PHP es incorrecta, `MAIL_MAILER` no es `smtp`, o `correo_dominios_permitidos` está vacía. | `storage/logs`; `PHP artisan schedule:list`; `PHP artisan dga:enviar-correos -v`; `SELECT estado, error FROM cmp_notificaciones ORDER BY created_at DESC LIMIT 5;`. |
| Correos en `error`: autenticación rechazada | Contraseña del buzón mal, o `MAIL_USERNAME`/`MAIL_FROM_ADDRESS` no coinciden con el buzón. | Pruebe el webmail con esa contraseña. El remitente debe ser el mismo buzón. |
| SMTP: no conecta / tiempo agotado | Puerto o seguridad incorrectos. | 465 con `MAIL_SCHEME=smtps`, o 587 con `MAIL_SCHEME=smtp`. `dga:diagnostico --smtp` prueba la conexión. |
| SMTP: error de certificado | Nombre de host distinto al del certificado. | Use `smtp.hostinger.com`. No ponga `MAIL_VERIFY_PEER=false` salvo para una prueba puntual. |
| **El cron no corre / sin salida** | Ruta de `PHP` o de `dga-backend` mal escrita; `%` sin escapar; el cron usa PHP < 8.3. | Ejecute el comando a mano por SSH; use el cron de una sola vez con salida a archivo (8.C). |
| **413** al subir una foto | `upload_max_filesize`/`post_max_size` de PHP más bajos que 10 MB. | Paso 4.5. El mensaje de la API dice cuál directiva subir. |
| Subida: «extensión/contenido no coincide» | Solo jpg, jpeg, png, webp, gif, heic/heif y pdf, y el contenido debe corresponder a la extensión. | Convierta el archivo. |
| **429** | Demasiados intentos de inicio de sesión (5 en 15 min) o límite de tasa por IP. | Espere el tiempo de `Retry-After`. Detrás de un proxy: `DGA_CONFIAR_PROXY`. |
| Las ligas de los correos salen rotas | `cmp_config.url_base` vacía. | Paso 5.5 / 9. |
| «Tu sesión terminó» seguido | Cambió `DGA_JWT_SECRET`, o se cambió rol/contraseña del usuario (invalida sus sesiones), o pasaron 8 h / 7 días. | Normal; iniciar sesión de nuevo. |
| El aprobador de Finanzas no ve los botones | No está ligado a un participante, o su tope no cubre el monto. | `PHP artisan dga:usuario ligar-participante USUARIO ID`; cerrar sesión y entrar. |
| Cuentas por pagar **no recibe el aviso** «Pago pendiente» | No hay participante activo con rol `cuentas_por_pagar`, o su correo no está en `correo_dominios_permitidos`; el cron no corre. | `SELECT id, correo, roles, activo FROM cmp_participantes;`, `PHP artisan dga:diagnostico`, `PHP artisan dga:enviar-correos -v`. Pasos 9 y 15. |
| «Registra al proveedor elegido en el catálogo…» al pedir la autorización | Regla de negocio: falta el proveedor (activo y con sus datos completos) en la requisición. | En la pestaña *Autorización* de la requisición, elegir o registrar al proveedor (Tipo, razón social, RFC, dirección fiscal, CP y CLABE si es transferencia). No es un fallo. |
| «Adquisiciones no cambia la razón social, el RFC, la CLABE…» | Separación de funciones: quien compra no corrige datos bancarios de un proveedor existente. | Lo corrige Cuentas por pagar, Finanzas o Dirección. No es un fallo. |
| La API devuelve una **página HTML** (503) en lugar de JSON | Alguien corrió `php artisan down` (modo mantenimiento de Laravel). | `PHP artisan up`. Evite `down` (ver `SEGURIDAD.md`). |

---

## 19. Lo que NO se probó (honestidad)

Todo se probó en local contra **PHP 8.3.36** y **MySQL 8.0.44** (Windows, con el servidor de desarrollo de PHP `php -S` y `php artisan`). **No se pudo probar:**

- **Apache / LiteSpeed reales:** los `.htaccess` se revisaron como texto; `php -S` no los interpreta. Verifique en vivo la lista del paso 17 (403/404, reescritura, cabecera `Authorization`, redirección a HTTPS).
- **MariaDB 10.6:** el SQL está en el subconjunto común, pero **no se corrió en MariaDB** (riesgos: `DEFAULT ('[]')` en columnas JSON, `JSON_CONTAINS` dentro de `CHECK`, columna generada, detección de JSON). Si Hostinger le da MariaDB, la importación puede ser la primera prueba real: avise de cualquier error con el mensaje exacto.
- **El SMTP real de Hostinger:** solo se probó contra un servidor SMTP de pruebas. El envío real, la entrega y el spam deben verificarse (paso 17), **incluido el aviso de baja con equipos no devueltos** (Fase 1).
- **Las migraciones `m103`–`m105` y el interruptor `DGA_MODULO_COMPRAS` en un Hostinger real** (ni con MariaDB, ni con `config:cache`): solo se probaron en local.
- **Triggers en hosting compartido:** el error 1419 real nunca se reprodujo (el servidor de pruebas tiene SUPER); solo se **simuló** (`DGA_TEST_SIN_TRIGGERS=1`).
- **El usuario de base sin DROP/DELETE** y `TRUNCATE`.
- **El cron de hPanel** (sintaxis de `%`, redirecciones y la ruta de PHP según su plan), el **plan de respaldos** de Hostinger y `mysqldump` en su servidor.
- **Composer en el servidor** y un `vendor/` precompilado en otro sistema operativo.
- **`config:cache`**, **`php artisan down`** en ejecución.
- **La aplicación completa en un navegador contra el hosting real**, HEIC, y la **auditoría de seguridad del front** contra XSS (el token vive en `localStorage`).
- **Límites de Hostinger** (correos por hora, procesos, memoria): no se midieron.

---

## Apéndice: comandos rápidos

```bash
PHP artisan migrate [--pretend] --force            # tablas (nunca migrate:fresh: bloqueado)
PHP artisan migrate:status                          # qué migraciones están aplicadas
PHP artisan dga:diagnostico [--smtp]                # revisar todo
PHP artisan dga:usuario crear|rol|password|desactivar|activar|ligar-participante|listar
PHP artisan dga:triggers [--estado]                 # instalar / ver triggers opcionales
PHP artisan dga:enviar-correos [--dry-run|-v|--solo-id=ID]    # (lo corre el planificador)
PHP artisan dga:intentos-borrado                    # (lo corre el planificador)
PHP artisan schedule:list                           # qué tareas hay y cuándo corren
PHP artisan dga:generar-instalador                  # regenera database/install_*.sql
```
Documentos relacionados: `ARQUITECTURA.md` (diseño y API), `SEGURIDAD.md` (qué está protegido y qué no), `GUIA_PARA_DESARROLLO.md` (cómo cambiar la plataforma), `quasar-app/DEPLOY.md` (roles y verificación funcional), `quasar-app/CAPACITACION.md`, `LEEME_PRIMERO.md` (en la raíz: orden de trabajo y reglas de negocio).
