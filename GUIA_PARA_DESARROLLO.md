# GUÍA PARA DESARROLLO — cómo mantener y cambiar la plataforma

Para el equipo de Desarrollo de TI: quien administra la plataforma y hace los cambios directamente. Se asume que conocen Laravel y PHP, pero **no** este proyecto.
Todos los ejemplos usan código y archivos reales del repositorio; los que dicen «EJEMPLO» son hipotéticos (no existen en el proyecto) y están marcados.
Lea primero `ARQUITECTURA.md` (§1 a §5) y la sección 6 de esta guía («Lo que no debe romperse»).

## 1. Mapa mental: «quiero…» → «toco…»

| Quiero… | Toco | Receta |
|---|---|---|
| Agregar una columna a una tabla | migración nueva (`database/migrations` + `database/sql`), `config/dga_politicas.php` si restringe columnas, guard si debe protegerse, front | §3.1 |
| Agregar una tabla | migración nueva, **`config/dga_politicas.php`** (sin política la API contesta 404), trigger opcional, front | §3.2 |
| Cambiar quién puede leer/escribir una tabla | `config/dga_politicas.php` (+ `Predicados` si hace falta una condición nueva) | §3.3 |
| Agregar una regla de negocio («no se puede X si Y») | un guard en `app/Dga/Domain/<Modulo>/` + línea en su `registro.php` | §3.4 |
| Agregar una función que el front llama con `rpc(...)` | clase en `app/Dga/Domain/<Modulo>/` + `Rpc::registrar` en su `registro.php` | §3.5 |
| Cambiar topes, umbrales, plazos de ligas, reglas del cotizador | tabla `cmp_config` y `cmp_participantes.tope_aprobacion` (desde la app) | §3.6 |
| Cambiar un correo | `Correo/Plantillas.php`, `Servicios/*.php`, o `quasar-app/src/lib/compras/outbox.js` (el de autorización) | §3.7 |
| Agregar una carpeta de archivos (bucket) | `config/dga.php` → `storage.buckets` | §3.8 |
| Crear, cambiar de rol, desactivar o ligar una **cuenta con acceso** (login) | `php artisan dga:usuario …` (solo consola) | §3.9 |
| Dar de alta, **cambiar de sucursal** o dar de baja a una **persona del Directorio** (líderes de área, aprobadores…), o cambiar quién puede administrarlas | la app (Directorio); política `cmp_participantes` + `ParticipantesGuard` + `access.js` | §3.9 y §3.18 |
| Que un líder reciba correos (`correo_dominios_permitidos`) | SQL o API como `admin` (no está en pantalla) | §3.9 y `DEPLOY_HOSTINGER.md` §16.4 |
| Cambiar el horario de las alertas, o los festivos si cambiara la ley | `quasar-app/src/lib/inventario/alertasControl.js` (es del front; los festivos se **calculan**, no se capturan) | §3.10 |
| Cambiar un mensaje en español | donde nace: `ApiError::regla(...)` o el front | §3.11 |
| Programar una tarea | `routes/console.php` | §3.12 |
| Agregar un **rol nuevo** (ejemplo real: `cuentas_por_pagar`) | migración (CHECK de roles), `dga_politicas.php`, `DgaUsuario`, guards y reglas de Compras, buckets, front, semilla y pruebas | §3.14 |
| Agregar una **compuerta de estado** (requisito para entrar a un estado; ejemplo real: el proveedor del catálogo) | `Domain/Compras/Reglas.php` + una clase de dominio + su espejo en el front | §3.15 |
| Extender el **catálogo de proveedores** (columna nueva) o los datos de un pago (`cmp_dinero.referencia`) | migración, `Proveedores.php`, `ProveedoresGuard`, política por columnas, front y `t29` | §3.16 |
| Cambiar las **reglas de cotización** (mínimo de cotizaciones, umbral de 1 o 3 cotizaciones, umbral de «compra menor», tipos de excepción), o entender una migración que mezcla `ALTER` + `UPDATE` condicionado + `INSERT` (ejemplos reales: `m204` y `m205`) y un guard que envuelve a otro (`CotizacionesGuard`) | `cmp_config` (desde la app), migración, `CotizacionesGuard`, `Reglas::problemaCotizaciones` / `problemaRegistro`, `RequisicionesGuard`, front, `t33` y `t34` | §3.17 |
| Apagar o encender **Compras** (Fase 1 «solo inventario»), o cambiar qué se bloquea cuando está apagado | `.env` `DGA_MODULO_COMPRAS` y `config/dga.php` (`modulos.compras`); `Dga\Modulos` y `ModuloCompras` | §3.19 |
| Cambiar el **árbol de ubicaciones**, el **responsable ligado al Directorio**, la **baja de personal** o los **cargos por pérdida** | migraciones `m103`–`m105`, `UbicacionesGuard`, `EquiposResponsableGuard`, `ParticipantesBajaGuard`, `CargosPerdidaGuard`, política y `access.js` | §3.20 |
| Correr o escribir pruebas | `tests/` | §4 |

## 2. Entorno de desarrollo local

Requisitos: **PHP 8.3** con las extensiones `pdo_mysql, mbstring, json, ctype, fileinfo, openssl, hash, tokenizer, filter`; **Composer**; **MySQL 8** (o MariaDB 10.6); **Node 18+** (front y pruebas).

```bash
cd backend-laravel
composer install                                  # con paquetes de desarrollo (Pint)
cp .env.example .env                              # complete DB_*, DGA_JWT_SECRET (64+ caracteres) y deje DGA_ENTORNO=desarrollo
php artisan key:generate
php artisan migrate --force                       # crea esquema + semillas + triggers en TU base local
php artisan dga:usuario crear admin --nombre="Administrador" --rol=admin --generar
php artisan dga:diagnostico
php -S 127.0.0.1:8000 -t public public/index.php  # API en http://127.0.0.1:8000/api/salud
```

- Use **una base local aparte** de cualquier base real; nunca apunte el `.env` de desarrollo a producción.
- Front contra su API local: en `quasar-app/`, `VITE_API_URL=http://127.0.0.1:8000/api npm run dev` (abre en `http://localhost:9000`) y en el `.env` del backend
  `DGA_CORS_ORIGENES=http://localhost:9000`. Para ver el front sin backend: `npm run dev` sin `VITE_API_URL` (modo demo, datos falsos).
- `php artisan list dga` muestra los comandos propios; `php artisan route:list` las 10 rutas; `php artisan schedule:list` las tareas programadas.
- Estilo de código: el repositorio incluye Laravel Pint (`vendor/bin/pint`); siga el estilo del archivo que edite (ver §5).
- Una excepción inesperada devuelve 500 genérico; con `DGA_ENTORNO=desarrollo` el campo `details` trae el mensaje, y siempre queda una línea en `storage/logs/app-AAAA-MM-DD.log`.

## 3. Recetas

### 3.1 Agregar una columna a una tabla existente

**Regla: nunca edite una migración ya aplicada** (`m001…m205` y `m103…m105`): cree una nueva.

1. Cree la clase de migración. El nombre **debe** ser `m` + 3 dígitos o más + `_descripcion_en_minusculas` (lo exige `dga:generar-instalador`). Convención de numeración: `m0xx` base, `m1xx` Inventario,
   `m2xx` Compras (la última es `m205`); use `m3xx` para módulos propios. Ojo: **Laravel aplica por el nombre del archivo** (`2026_10_01_0000NN_…`), no por el número `mNNN`; `m103`–`m105` (Fase 1) se aplican después de `m205`. Los números `m103`, `m104` y `m105` (Fase 1 «solo inventario»), `m202` y `m203` (catálogo de proveedores), `m204` (compra menor) y `m205` (tres cotizaciones y excepción) **ya existen**: los ejemplos de esta guía usan otros. Para migraciones reales que mezclan `ALTER`, `UPDATE` condicionado e `INSERT` idempotente, vea §3.17.
   ```bash
   php artisan make:migration m106_inv_equipos_notas_garantia     # EJEMPLO: crea database/migrations/AAAA_MM_DD_HHMMSS_m106_inv_equipos_notas_garantia.php
   ```
2. Reemplace el cuerpo de la clase por el patrón de las migraciones del proyecto (véase `2026_10_01_000007_m102_texto_largo.php`):
   ```php
   <?php
   use Dga\Support\MigracionSql;
   use Illuminate\Database\Migrations\Migration;

   return new class extends Migration
   {
       public function up(): void
       {
           MigracionSql::aplicar('m103_inv_equipos_notas_garantia.sql');
       }

       public function down(): void
       {
           MigracionSql::sinReversa();   // nada se borra: las migraciones no se revierten
       }
   };
   ```
3. Escriba el SQL en `database/sql/m103_inv_equipos_notas_garantia.sql` (subconjunto común MySQL 8 / MariaDB 10.6). Ejemplo real de estilo: `m102_texto_largo.sql`
   (`ALTER TABLE \`inv_equipos\` MODIFY \`foto_url\` MEDIUMTEXT NULL DEFAULT NULL;`). Para el EJEMPLO:
   ```sql
   -- m103: notas de garantía por equipo (EJEMPLO).
   ALTER TABLE `inv_equipos` ADD COLUMN `notas_garantia` TEXT NULL DEFAULT NULL;
   ```
   Tipos: el motor reconoce `TINYINT(1)` → bool, enteros, `DECIMAL`/`FLOAT`, `DATETIME`/`TIMESTAMP` (se guardan en **UTC**, `DATETIME(3)`), `DATE`, `TIME`, `JSON` y texto. Dinero y cantidades: `DECIMAL(16,2)` / `DECIMAL(16,4)`.
   Una clave foránea no lleva `ON DELETE CASCADE` (nada se borra): déjela en `RESTRICT` (omitido).
4. Aplique en local y regenere los instaladores de phpMyAdmin:
   ```bash
   php artisan migrate --force
   php artisan dga:generar-instalador          # obligatorio: actualiza database/install_*.sql
   ```
5. ¿Hay que tocar algo más?
   - **Permisos** (`config/dga_politicas.php`): solo si la regla de esa tabla enumera `columnas` escribibles (p. ej. `profiles` solo deja editar `display_name` y `participante_id`); agregue la nueva columna ahí.
     Una columna que la API **nunca** debe devolver ni aceptar va en `'ocultas' => [...]` de la tabla.
   - **Guard**: `Dga\Domain\Inventario\EquiposOperadoresGuard::COLUMNAS` lista las columnas de compra/identidad que `capturista` y `mantenimiento` **no** pueden cambiar. Si la nueva columna es evidencia de compra, agréguela.
   - **Bitácora**: automática (`Writer` registra antes/después de cada columna; excepto campos cuyo nombre contenga `token|secret|password|hash`).
   - **Triggers**: `m004_triggers.sql` guarda en `inv_intentos_borrado_log.antes_json` un `JSON_OBJECT` con las columnas de cada tabla. Una columna nueva no aparece en ese resumen de un intento de borrado;
     si le importa, reinstale ese trigger en una migración nueva `m2xx_..._triggers.sql` (`DROP TRIGGER IF EXISTS …; CREATE TRIGGER …`, ver §3.13).
   - **Caché del esquema**: `MigracionSql` la invalida sola. Si algún día usa el *Schema Builder* de Laravel en una migración, borre `storage/framework/cache/dga/schema-*.json` (o espere `DGA_SCHEMA_CACHE_TTL`).
   - **Front**: las pantallas y `quasar-app/src/lib/...` (tipos, formularios, exportaciones) no se enteran solas.
6. Pruebas: agregue una en `tests/` (ver §4).
7. Producción: `php artisan migrate --pretend` (ver el SQL) y `php artisan migrate --force` (`DEPLOY_HOSTINGER.md`, paso 16).

### 3.2 Agregar una tabla nueva

1. Migración + SQL, igual que §3.1. Modelo de estilo real: `inv_equipos_movimientos` en `m001_esquema.sql` (id `VARCHAR(64)`, `created_at DATETIME(3)`, claves foráneas sin `CASCADE`). EJEMPLO:
   ```sql
   -- m301: notas de servicio por equipo (EJEMPLO, no existe en el proyecto).
   CREATE TABLE IF NOT EXISTS `inv_equipos_notas_servicio` (
     `id` VARCHAR(64) NOT NULL,
     `equipo_id` VARCHAR(64) NOT NULL,
     `nota` TEXT NOT NULL,
     `registrado_por` VARCHAR(255) NULL DEFAULT NULL,
     `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     PRIMARY KEY (`id`),
     CONSTRAINT `inv_equipos_notas_servicio_equipo_id_fkey` FOREIGN KEY (`equipo_id`) REFERENCES `inv_equipos` (`id`)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
   ```
2. **Declárela en `config/dga_politicas.php`**; sin eso la API la trata como inexistente (404, «deny by default»):
   ```php
   'inv_equipos_notas_servicio' => $simple($AUTH, ['admin', 'capturista', 'mantenimiento'], []),   // select: cualquier sesión · insert: operadores · update: nadie
   ```
   (`$simple(select, insert, update)` está definido al inicio del archivo; para condiciones por fila use el formato largo de `inv_equipos`).
3. Bitácora: automática. Triggers de defensa (opcional pero recomendado, **nada se borra**): agregue su `trg_bd_<tabla>` en un archivo nuevo `m3xx_..._triggers.sql` (el sufijo `_triggers` es lo que lo clasifica como PARTE B opcional en el instalador)
   y una migración que llame `MigracionSql::aplicarTriggers('m302_..._triggers.sql')` (copie `2026_10_01_000008_m201_compras_triggers.php`). Patrón del trigger: ver `trg_bd_inv_equipos_movimientos` en `m004_triggers.sql` (escribe en `inv_intentos_borrado_log` y luego `SIGNAL SQLSTATE '45001'`).
   Si la tabla debe ser de solo inserción, agregue también un `trg_au_<tabla>` (`BEFORE UPDATE`, `SIGNAL '45002'`) como `trg_au_cmp_aprobaciones`.
4. Si la tabla es de soporte técnico (contadores, intentos), agréguela a `Audit::SIN_BITACORA` (`app/Dga/Audit/Audit.php`) para que no genere bitácora, y **no** la declare en las políticas.
5. `php artisan migrate --force`, `php artisan dga:generar-instalador`, pruebas (§4).
6. `dga:triggers --estado` cuenta los triggers esperados leyendo los archivos `m*_triggers.sql`: el «50» de la documentación (36 + 4 de `m004`, 9 de `m201`, 1 de `m203`) pasará a ser el nuevo total; actualice los textos y las pruebas que lo mencionan (`t01` verifica el total). Así se agregó `trg_bd_cmp_proveedores` con `m203_compras_proveedores_triggers.sql` (modelo a copiar).

### 3.3 Cambiar quién puede qué (permisos)

Todo está en `config/dga_politicas.php` (formato en `ARQUITECTURA.md` §7). Ejemplos reales del archivo:

```php
// 1) Dar o quitar un rol: Tesorería ya no lee compras → quítelo de la lista; para que lea cotizaciones, agréguelo:
'cmp_cotizaciones' => $simple(['admin', 'adquisiciones', 'finanzas'], $ADMIN_ADQ, $ADMIN_ADQ),

// 2) Condición por fila: el custodio de TI solo actualiza recepciones con destino 'ti'
'cmp_recepciones' => [ ... 'update' => [
    ['roles' => ['admin']],
    ['roles' => ['capturista'], 'donde' => [['igual', 'destino', 'ti']]],
    ['roles' => ['mantenimiento'], 'donde' => [['igual', 'destino', 'mantenimiento']]],
]],

// 3) Columnas escribibles: admin solo edita estas dos columnas de profiles
'update' => [['roles' => ['admin'], 'columnas' => ['display_name', 'participante_id']]],
```

Reglas para no equivocarse:
- Un rol sin regla para el comando recibe **403** (**401** sin sesión). Las reglas de una tabla se combinan con **OR**; dentro de una regla, los predicados de `donde` con **AND**.
- Lo que no está en el archivo **no se expone**. `cmp_tokens` está declarado con listas vacías a propósito (las ligas de un solo uso no se leen por la API).
- Un **predicado nuevo** se agrega en `app/Dga/Policy/Predicados.php` (`evaluar()`; y `aSql()` solo si se usará para filtrar *lecturas*, porque entonces se traduce a SQL).
- **Limitación importante del motor de lecturas:** `select` decide **qué filas** ve cada rol, no **qué columnas**; `ocultas` esconde una columna para **todos**. No existe hoy «ocultar costos solo a
  `adquisiciones`». Por eso «sin costos» es solo de pantalla (H6, `SEGURIDAD.md`).
- **Cerrar H6 (lectura más estrecha que la actual).** Opciones, de menor a mayor trabajo: (a) quitar roles de la lista de `select` de las tablas sensibles (`inv_equipos`, `inv_cargos_perdida`, `inv_responsivas`, `cmp_dinero`,
  `cmp_aprobaciones`, `cmp_cotizaciones`, `cmp_requisiciones`) si ese rol no necesita leerlas **en absoluto** (cuidado: la pantalla de ese rol puede depender de esa lectura; pruebe con el front);
  (b) agregar un predicado de fila (p. ej. «solo las mías») — hoy `Predicados::aSql` no recibe el contexto del usuario, por lo que un predicado dependiente de quién lee exige agregarle el parámetro `$ctx` en `Policy::filtroSelect`;
  (c) agregar al motor un `'ocultas_por_rol'` (nuevo código en `Rest::get`). Cualquiera de ellas es un cambio de contrato: avise a Dirección.
- **Las pruebas de permisos comparan contra el comportamiento original** (`t03-permisos`, `t11-inv-politicas` usan una matriz derivada de las políticas de Postgres, `tests/fixtures/pg-schema.json`, `tests/lib/matriz.mjs`). Un cambio **deliberado**
  debe reflejarse en esa matriz o esas pruebas fallarán; no «arregle» la prueba sin que Dirección haya aprobado el cambio de permiso.
- El front **también** filtra por rol (`quasar-app/src/lib/access.js`): cambiar el permiso en el backend no cambia el menú ni los botones.

### 3.4 Agregar una regla de negocio (guard)

Un guard es una clase con `beforeInsert`, `beforeUpdate` y/o `afterWrite` sobre **una tabla**; corre en REST y en toda escritura hecha con `Writer`, dentro de la transacción. Ejemplo real: `app/Dga/Domain/Inventario/EquiposOperadoresGuard.php`
(los operadores no cambian datos de compra) y `Domain/Compras/Guards/BloqueoGuard.php` (partidas y cotizaciones congeladas tras salir de cotización) y `Domain/Compras/Guards/CotizacionesGuard.php` (envuelve al anterior y agrega las reglas del registro de compra menor; ver §3.17). La excepción de cotizaciones la congela `Domain/Compras/Guards/RequisicionesGuard.php` desde `en_autorizacion` (§3.17).

EJEMPLO (hipotético): «un equipo dado de baja ya no se reubica». Archivo `app/Dga/Domain/Inventario/EquiposBajaGuard.php`:
```php
<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Ctx;
use Dga\Errors\ApiError;
use Dga\Guards\BaseGuard;

/** EJEMPLO: un equipo en estado «baja» no cambia de ubicación (solo lo corrige Dirección). */
final class EquiposBajaGuard extends BaseGuard
{
    public function beforeUpdate(Ctx $ctx, array $viejo, array $nuevo): array
    {
        if ($viejo['estado'] === 'baja' && $viejo['ubicacion_id'] !== $nuevo['ubicacion_id'] && !$ctx->tieneRol('admin')) {
            throw ApiError::regla('Un equipo dado de baja no se reubica: solicita a Dirección que lo corrija.');
        }
        return $nuevo;
    }
}
```
Regístrelo en `app/Dga/Domain/Inventario/registro.php` (el **orden de registro es el orden de ejecución**):
```php
Guards::registrar('inv_equipos', new EquiposBajaGuard());
```
Puntos clave:
- Las filas ya vienen en **representación de API** (bool, int, float, arreglos, fechas ISO `Z`). Para comparar con la semántica de Postgres (NULL = NULL, números por valor) use `Comparar::algunaDistinta(...)`.
- Para rechazar: `throw ApiError::regla('mensaje en español')` (HTTP 400, código `P0001`). Revierte **toda** la transacción, incluido lo que escribieron otros guards.
- Para escribir en **otra** tabla desde un guard use `Writer::insertar/actualizar` (así corren sus guards y la bitácora); lea con `Writer::leer($ctx, 'tabla', ['id' => …], true)` (el `true` bloquea la fila: `FOR UPDATE`).
- **Front con backend real:** al cerrar sesión (y cuando la sesión termina sola) la página se **recarga** y se **vacían las cachés** entre usuarios, para que nada del usuario anterior quede en memoria. Además el front **no pide a la API las tablas que el rol no puede leer**: la lista explícita está en `quasar-app/src/lib/access.js` (`canReadTabla`, constante `TABLAS_SIN_LECTURA`). Si al cambiar `config/dga_politicas.php` un rol recibe 403 en una tabla que el front sí pide, agréguela ahí (y a la inversa, si le da lectura, quítela).
- Dinero: `Dga\Support\Dec` o SQL con `DECIMAL`; nunca compare `float` con `==` donde importe el centavo.
- Tiempo: `Clock::ahora()` / `Clock::iso()`, nunca `NOW()` ni `new DateTime()`.
- Las **RPC se saltan `Policy` pero no los guards**; el rol `'sistema'` (cron/CLI) y la sesión de RPC por token usan `Sesion::$sistema` (Compras) para omitir validaciones de rol: no lo use sin entender `Domain/Compras/Sesion.php`.
- **Regla espejo en el front:** varias reglas de Compras están duplicadas en el front para mostrar botones y mensajes (`ESTADOS_TRANSICIONES` en `quasar-app/src/lib/compras/tipos.js`, `requisitoFaltante` en `…/requisiciones.js`,
  `totalComparableDe` en `…/analisisCotizaciones.js`, `puedeDecidirFolio` en `…/aprobaciones.js`). **El backend manda** (es la barrera); si cambia una regla, cambie también su espejo o el usuario verá botones que el servidor rechazará.
- Defensa en profundidad opcional: si la regla es simple y no depende de quién opera, puede duplicarse como trigger (ver `m201_compras_triggers.sql`). No es obligatorio.
- Pruebe: guard de prueba como `tests/fixtures/bootstrap-extra.php` y un caso en la prueba del módulo (`t10-inv-guards` para Inventario, `t28-compras-guards-rest` para Compras).

Reglas de Compras que viven en **constantes** (no en la base): transiciones y rol por estado → `Domain/Compras/Reglas.php` (`TRANSICIONES`, `ROLES_POR_ESTADO`); mensajes de autorización →
`Servicios/Autorizacion.php` (`MSG_*`); límite de 1.5 MB de la requisición pública → `Servicios/Requisiciones.php` (`strlen($json) > 1500000`).

### 3.5 Agregar una RPC

Una RPC es una función que el front llama con `POST /api/rpc/{nombre}` y devuelve JSON. Se usan para operaciones públicas acotadas (sin sesión) y para lógica que no encaja en REST. Ejemplo real: `trasladar_material`
(`app/Dga/Domain/Inventario/TrasladarMaterial.php`) o `verificar_equipo` (`VerificarQr.php`, pública, devuelve solo identificación y custodia, nunca costos).

EJEMPLO: `inv_resumen_ubicacion` (hipotética), solo para `admin` y `capturista`. Archivo `app/Dga/Domain/Inventario/ResumenUbicacion.php`:
```php
<?php
declare(strict_types=1);

namespace Dga\Domain\Inventario;

use Dga\Ctx;
use Dga\Rpc\Params;

final class ResumenUbicacion
{
    /** @return array<string,mixed> */
    public static function ejecutar(Ctx $ctx, Params $p): array
    {
        $id = $p->texto('p_ubicacion_id', true, null, 64);          // requerido, máx. 64 caracteres
        $n = (int) $ctx->db->valor('SELECT COUNT(*) FROM inv_equipos WHERE ubicacion_id = ?', [$id]);   // SIEMPRE parametrizado
        return ['ubicacion_id' => $id, 'equipos' => $n];
    }
}
```
Registro en `app/Dga/Domain/Inventario/registro.php`:
```php
Rpc::registrar('inv_resumen_ubicacion', [ResumenUbicacion::class, 'ejecutar'], ['roles' => ['admin', 'capturista']]);
```
Reglas:
- Opciones: `['publico' => true]` (sin sesión), `['roles' => [...]]` (solo esos roles) o ninguna (cualquier sesión). El nombre: `^[a-z][a-z0-9_]{0,62}$`.
- Parámetros con `Params`: `texto`, `numero`, `entero`, `booleano`, `fecha` (`AAAA-MM-DD`), `json`, `tiene`, `todos`. Nombres `p_*` o `payload`.
- **La forma del resultado es contrato con el front:** un `jsonb` → objeto; `returns table` → lista de objetos (vacía si no hay); `void` → `null`; escalar → el valor. Respete mayúsculas/minúsculas de las claves existentes (Compras usa camelCase en payloads; no mezcle).
- Corre en **una transacción** con el contexto de auditoría ya fijado. Para escribir use `Writer` (aplica guards y bitácora). Una RPC **pública** que escribe debe etiquetar al actor: `$ctx = $ctx->conEtiqueta('Auditor externo');`.
- Una RPC **pública** (`publico`) llamada sin sesión pasa por el **límite de tasa por IP** (300/min por omisión). Ajuste con `DGA_TASA_POR_RPC=mi_rpc=30/600` o en `RateLimit::POR_RPC`. No devuelva correos, costos ni tokens ajenos desde una RPC pública.
- Del lado del front se llama con `supabase.rpc('nombre', { p_… })` (`quasar-app/src/lib/apiClient.js` imita la parte de supabase-js que usa la app).
- Prueba: copie el estilo de `t12-inv-rpc` (Inventario) o `t24-compras-rpc-publicas` (Compras).

### 3.6 Cambiar topes, umbrales, horarios y reglas de configuración

Casi todo se ajusta **sin tocar código**, y **desde la aplicación** (Directorio → Reglas / editar persona; solo `admin`), de modo que el cambio pase por la API y quede en la **bitácora**.

| Qué | Dónde vive | Valor de fábrica |
|---|---|---|
| Tope de aprobación de cada aprobador de Finanzas | `cmp_participantes.tope_aprobacion` (MXN, inclusivo; `NULL` = sin tope). Solo `admin` lo cambia (lo impone `ParticipantesGuard`) | por persona (semilla) |
| Aviso informativo a Dirección | `cmp_config` `umbral_direccion` | 50000 |
| Cotizaciones que se exigen **desde** el umbral de abajo (proveedores distintos, salvo excepción documentada) | `cotizaciones_minimas` | **3** (`m205` lo cambia de 1 a 3 solo si aún vale 1). **Lo hace cumplir el servidor** (`Reglas::problemaCotizaciones`, §3.17) |
| Umbral: compras **menores a** este monto basta 1 cotización; desde este monto (incluido) aplica `cotizaciones_minimas` | `umbral_cotizacion_simple` | **1000** (antes 2000 «ejemplo por confirmar»; `m205` lo cambia solo si aún vale 2000). Es «menor a» **estricto**: $1,000.00 ya exige tres |
| **Compra menor**: por debajo de este monto (estrictamente menor) no se pide cotización, solo el registro; sigue requiriendo la autorización de Finanzas | `umbral_sin_cotizacion` | **100** (nuevo en `m204`; **lo hace cumplir el servidor**, ver §3.17) |
| Vigencia de las ligas de aprobación | `dias_expira_token` | 15 |
| Tolerancia entre monto real y autorizado | `tolerancia_diferencia_pct` | 0 |
| IVA del comparativo / pesos del cotizador | `iva_pct` / `cotizador_pesos` (JSON; suman 100) | 16 / 40-15-10-10-15-5-5 |
| Agrupar alertas de intentos de borrado | `alerta_borrado_ventana_minutos` | 5 |
| Correo: dominios, remitente, copias, límite, antigüedad, intentos | `correo_dominios_permitidos`, `correo_remitente_nombre`, `correo_responder_a`, `copias_respaldo`, `correo_limite_diario`, `correo_max_antiguedad_horas`, `correo_max_intentos` | ver semilla |
| `url_base` (ligas de los correos) | `url_base` | vacío: **debe llenarse** |
| `umbral_ceo` | **en desuso** (se conserva por compatibilidad) | 100000 |

- Valores JSON: texto entre comillas dobles, números sin comillas, listas como `["a","b"]`. Por SQL: `UPDATE cmp_config SET valor = '75000' WHERE clave = 'umbral_direccion';` / `valor = JSON_QUOTE('https://dga.empresa.mx')` / `valor = JSON_ARRAY('empresa.mx')`.
  **Evite cambiarlos por SQL directo** (phpMyAdmin): no deja bitácora de quién lo hizo; si lo hace, deje constancia por escrito.
- **Cuidado con la semilla:** `semilla_participantes*.sql` es idempotente y **restablece el tope** a lo que diga el archivo cada vez que se corre.
- Se leen con `Domain/Compras/Cfg.php` (`Cfg::num`, `texto`, `lista`, `valor`): para una **clave nueva** agréguela con una migración (`INSERT INTO cmp_config (clave, valor, descripcion) VALUES (…) ON DUPLICATE KEY UPDATE clave = clave;`, como en `m003_semillas.sql` y, el caso más reciente, `m204_compras_compra_menor.sql` con `umbral_sin_cotizacion`) y léala con `Cfg`. Para **cambiar el valor de fábrica** de una clave ya existente use un `UPDATE` **condicionado al valor anterior** (`… WHERE clave = 'cotizaciones_minimas' AND CAST(valor AS CHAR) = '3'`): así no pisa lo que Finanzas ya haya cambiado (§3.17). Si la clave la edita la app, el front la lee de `quasar-app/src/lib/compras/config.js` (`CLAVES`) y la pantalla es `ReglasTab.vue`.
- Las alertas por plazo (autorización lenta > 3 h hábiles, dinero sin comprobar > 1 día natural…) las calcula el **front** (§3.10), no el backend.
- Cambiar una regla de **monto o de estado** (no solo un valor) es cambio de código y de contrato: ver §3.4 y su aviso sobre las reglas espejo del front.
- Cambiar **límites de tasa** (anti abuso) es de `.env` (`DGA_TASA_*`); cambiar el **bloqueo de login**, de `DGA_LOGIN_*`.

### 3.7 Cambiar una plantilla de correo

Hay **tres** lugares, según el correo:
1. **Marco común** (encabezado «GRUPO VIZCARRA · COMPRAS INDIRECTAS», colores, botones): `app/Dga/Domain/Compras/Correo/Plantillas.php`, método `html()`. Mismo método para todos los correos. Cambiarlo afecta a todos.
2. **Contenido de cada correo del sistema** (recibimos tu requisición, nueva requisición, autorizada/rechazada, fondos por entregar, entrega confirmada, aviso a Dirección): en los servicios,
   `Domain/Compras/Servicios/Requisiciones.php` y `Servicios/Autorizacion.php` (busque `Outbox::encolar(` y `Notificador::rol(`); la alerta de intento de borrado, en `Audit/IntentosBorrado.php` (`alertarDireccion`).
   Asunto y cuerpo son texto PHP; escape siempre lo dinámico con `Plantillas::esc(...)`.
3. **El correo de autorización a Finanzas (asunto + HTML) lo arma el FRONT** y lo manda a la RPC `cmp_solicitar_autorizacion` (`p_asunto`, `p_html`): se edita en `quasar-app/src/lib/compras/outbox.js` (ver `MARCADOR_APROBAR` = `{{LIGA_APROBAR}}`).
   El backend solo sustituye los marcadores `{{NOMBRE}}`, `{{LIGA_APROBAR}}`, `{{LIGA_RECHAZAR}}`, `{{LIGA_AJUSTE}}` (`Autorizacion::emitir`); si el front no manda HTML, usa uno básico. Cambiar la plantilla exige **recompilar el front**.

Reglas: los correos de tipo `autorizacion*` llevan ligas de un solo uso y **no** se copian a `copias_respaldo` ni los lee la API. Cambiar un **tipo** (`tipo` de la cola) es contrato con el emisor y con la API (`cmp_notificaciones` filtra por `autorizacion%`).
Pruebe con `php artisan dga:enviar-correos --dry-run` y, en un entorno de prueba, `DGA_SMTP_REDIRIGIR_A=su-correo-interno` para que todo salga solo a esa dirección.

### 3.8 Agregar un bucket de archivos

Los buckets son **código/config**, no `.env`: `config/dga.php`, clave `storage.buckets`. Hoy hay tres (`inventario-fotos`, `inventario-facturas`, `inventario-responsivas`). Fotos y responsivas usan `$bucket = ['publico' => true, 'roles_subida' => ['admin','capturista','mantenimiento','adquisiciones']]`; **`inventario-facturas`** usa `$bucketFacturas`, con los mismos roles **más `tesoreria` y `cuentas_por_pagar`**, porque también guarda los comprobantes de Compras (la comprobación del gasto en efectivo de Tesorería y el comprobante de la transferencia o del pago con tarjeta de Cuentas por pagar; un rol sin permiso de subida no puede adjuntar su comprobante). EJEMPLO:
```php
'buckets' => [
    // …los tres existentes…
    'compras-comprobantes' => ['publico' => false, 'roles_subida' => ['admin', 'adquisiciones', 'tesoreria'], 'roles_lectura' => ['admin', 'adquisiciones', 'finanzas', 'tesoreria']],
],
```
- Nombre: `^[a-z0-9][a-z0-9-]{1,62}$`. `publico => true`: cualquiera con la URL lee (como las fotos de equipos). `publico => false`: exige sesión y, si hay `roles_lectura`, uno de esos roles.
- Reglas que **no** son configurables por bucket: solo imágenes y PDF, MIME real por contenido, nunca sobrescribe ni borra, máximo `DGA_STORAGE_MAX_BYTES`. Ampliar los tipos permitidos es cambio de código en `Dga\Storage\Storage::MIME_POR_EXT` y una decisión de seguridad.
- Los archivos quedan en `DGA_STORAGE_RUTA/<bucket>/...` (se incluye en el respaldo: `DEPLOY_HOSTINGER.md` §14).
- El front sube con `supabase.storage.from(bucket).upload(ruta, archivo)` (`apiClient.js`) y guarda la URL devuelta. Prueba: `t06-storage`.

### 3.9 Usuarios: dos clases y quién administra cada una

En la plataforma «usuario» son **dos cosas distintas** (confundirlas es el error más común):

| | **(a) Personas del Directorio** (`cmp_participantes`) | **(b) Cuentas con acceso** (`profiles`) |
|---|---|---|
| Qué son | Fichas sin contraseña: nombre, correo, área, sucursal, puesto, roles de proceso. Los **líderes de área son de esta clase** (no tienen cuenta): eligen su nombre en la liga pública `/compras/nueva`; la lista = participantes **activos** con rol `solicitante` (`cmp_directorio_publico`). Reciben los correos. | Usuario + contraseña + rol de acceso (`admin, capturista, mantenimiento, adquisiciones, finanzas, tesoreria, cuentas_por_pagar, talento, solicitante`). Entran a la aplicación. |
| Dónde se administran | **En la aplicación (Directorio)**: alta, cambio de sucursal/área/correo/puesto, baja con motivo, reactivación, importación por CSV. | **Solo por consola**: `php artisan dga:usuario …` (comandos en `DEPLOY_HOSTINGER.md` §15). Por diseño no hay pantalla ni API para roles y contraseñas (menos superficie de escalamiento): la API a un `admin` solo le deja editar `display_name` y `participante_id`. |
| Quién | `admin`, `talento`, `capturista` y, **solo sobre solicitantes**, `adquisiciones` (§3.18). | Desarrollo de TI. |

**Cuentas con acceso (b).** No hay registro público.
- Roles válidos: `admin, capturista, mantenimiento, adquisiciones, finanzas, tesoreria, cuentas_por_pagar, talento, solicitante`. Un rol **nuevo** es un cambio mayor: sigue la lista de §3.14 (el ejemplo real es `cuentas_por_pagar`).
- **Cuentas recomendadas para el equipo** (una por persona; **no se comparten**: rompería la bitácora): Hugo → `admin` (administra todo; `admin` no aprueba compras); Rubén (Desarrollo Organizacional) → `talento` (administra el Directorio y ve responsivas; sin acceso a finanzas); Mauricio → su cuenta `adquisiciones` (administra solicitantes). Comandos de ejemplo (sin contraseñas escritas):
  ```bash
  php artisan dga:usuario crear usuario.admin   --nombre="Nombre Apellido" --rol=admin   --generar
  php artisan dga:usuario crear usuario.talento --nombre="Nombre Apellido" --rol=talento --generar
  php artisan dga:usuario crear usuario.compras --nombre="Nombre Apellido" --rol=adquisiciones --password-env=DGA_PW
  ```
- **La persona de Cuentas por pagar ya está definida** (Finanzas/Dirección); su nombre y correo van **solo** en `SEMILLA_CORREOS_REALES_mysql.sql` (se entrega por separado), no en estos documentos. Hay que hacer **dos cosas distintas**: cargar la semilla real (el *participante* recibe los avisos) y crear su *usuario* para que entre a la aplicación.
- La cuenta de **Cuentas por pagar** se crea con `php artisan dga:usuario crear cuentas1 --nombre="Cuentas por pagar" --rol=cuentas_por_pagar --generar`; **no** necesita liga con un participante (solo Finanzas la necesita, para aprobar). Para que reciba el aviso «Pago pendiente» debe existir además **su participante** en el directorio con el rol `cuentas_por_pagar` y su correo real (`dga:diagnostico` avisa si falta alguno de los dos).
- **Cambiar rol, contraseña o desactivar invalida al instante** las sesiones abiertas del usuario (`profiles.token_valido_desde`). **Nada se borra:** se desactiva (y se puede reactivar con `activar`).
- Una cuenta `finanzas` solo puede aprobar dentro de la app si está **ligada** a un participante del directorio con el rol `finanzas` y un tope que cubra el monto: `php artisan dga:usuario ligar-participante USUARIO ID_PARTICIPANTE`. El `id` del participante se ve con `SELECT id, nombre FROM cmp_participantes WHERE activo;` (no hay comando que los liste).
- Cada cambio queda en la bitácora (`USUARIO_CREADO`, `USUARIO_ROL`, `USUARIO_PASSWORD`, `USUARIO_ACTIVADO`/`USUARIO_DESACTIVADO`, `USUARIO_LIGADO`). Las contraseñas no se pasan por argumento: `--generar`, `--password-env=VAR` o `--password-stdin`.

**Personas del Directorio (a): recetas.** Todas se hacen en la aplicación (Directorio), sin tocar código; quien no puede administrar a una persona la ve en solo lectura.
- **Dar de alta a un líder:** «+ Agregar persona» (rol Solicitante) o «Importar CSV» → «Descargar plantilla CSV». Columnas `nombre,correo,area,sucursal,puesto,roles` (varios roles separados por «; »; vacío = Solicitante); `sucursal` = nombre del catálogo de ubicaciones (`inv_ubicaciones`: 12 sucursales, 5 CEDIS y 12 oficinas/áreas, tal como en `database/sql/m003_semillas.sql`). Los nombres y correos reales **no** van en el paquete ni en estos documentos.
- **Cambiar de sucursal (o de área, puesto, correo):** «Editar» sobre la persona y guardar. Si cambia el correo, el nuevo debe estar cubierto por `correo_dominios_permitidos` o dejará de recibir avisos.
- **Dar de baja:** «Desactivar» con **motivo** (`activo`, `motivo_baja`; sale de la liga; nada se borra). Si tenía **cuenta con acceso**: `php artisan dga:usuario desactivar USUARIO` (sesiones invalidadas al instante). Si tenía un **rol crítico**, solo `admin` puede darla de baja y debe quedar **otro titular activo** (la app avisa; `dga:diagnostico` revisa Cuentas por pagar). Reactivar: «Reactivar» (y `dga:usuario activar`).
- **Correos de los líderes:** el emisor solo envía a lo que cubra `cmp_config.correo_dominios_permitidos` (entrada con «@» en medio = dirección exacta; `dominio.mx` o `@dominio.mx` = todo el dominio, sin subdominios). Esa lista **no se edita desde la pantalla**: SQL de ejemplo y verificación en `DEPLOY_HOSTINGER.md` §16.4. Un líder fuera de la lista queda registrado pero no recibe avisos.

### 3.10 Cambiar el horario de las alertas (y los festivos, si algún día cambia la ley)

Son del **front**: `quasar-app/src/lib/inventario/alertasControl.js` → `HORARIO_EMPRESA` (lunes–viernes 9:00–18:00, sábado 9:00–16:00, domingo sin atención) y los festivos.
**Los festivos ya no se capturan año por año ni hay nada que confirmar con Recursos Humanos:** solo suspenden labores los **descansos obligatorios oficiales de México (Ley Federal del Trabajo, art. 74)**, y la función pura `festivosOficiales(anio)` los **calcula** para cualquier año:
1 de enero; primer lunes de febrero; tercer lunes de marzo; 1 de mayo; 16 de septiembre; 1 de octubre **solo** cuando corresponde la transmisión del Poder Ejecutivo Federal (cada seis años: 2024, 2030, 2036…; la regla es `(anio − 2024) % 6 === 0`); tercer lunes de noviembre; 25 de diciembre. Un festivo en sábado no se labora (como el domingo). Ejemplos: 2026 = 01-01, 02-02, 03-16, 05-01, 09-16, 11-16, 12-25; 2027 = 01-01, 02-01, 03-15, 05-01, 09-16, 11-15, 12-25.
La constante `FESTIVOS` se arma con `Array.from({ length: 17 }, (_, i) => festivosOficiales(2024 + i)).flat()`, es decir, **2024 a 2040**.
- **Si la ley cambia** (otro día de descanso, o se mueve uno): edite `festivosOficiales` (y las pruebas del front que verifican los festivos), corra `npm run test:compras`, **recompile** (`VITE_API_URL=/api npm run build`) y suba `dist/spa`.
- **Antes de 2041** conviene subir el `length` de 17 (o hacer que `FESTIVOS` llame a `festivosOficiales` del año consultado): más allá de 2040 la lista no tendría festivos y las alertas contarían esos días como hábiles.
- El backend no usa festivos.

### 3.11 Dónde están los mensajes en español que ve el frontend

El front muestra tal cual el campo `message` del error (`apiClient.js`), así que los textos nacen aquí:

| Mensaje de… | Archivo |
|---|---|
| Reglas de negocio de Inventario | `app/Dga/Domain/Inventario/*.php` (`ApiError::regla`) |
| Reglas de Compras (estados, aprobaciones, requisiciones, cotizaciones, participantes) | `Domain/Compras/Guards/*.php`, `Reglas.php`, `Servicios/*.php` |
| Compra menor (un solo registro, excluyente, monto menor al umbral, precio de todas las partidas) | `Domain/Compras/Guards/CotizacionesGuard.php`, `Reglas::problemaRegistro()` / `Reglas::umbralSinCotizacionTexto()` |
| Tres cotizaciones por monto y excepción (mensaje de las tres cotizaciones, tipo, «instruida por», justificación, congelada desde `en_autorizacion`) | `Reglas::problemaCotizaciones()` / `Reglas::problemaExcepcion()`, `Domain/Compras/Guards/RequisicionesGuard.php` |
| Catálogo de proveedores (RFC, CLABE, CP, datos obligatorios, baja, «Adquisiciones no cambia…») | `Domain/Compras/Proveedores.php`, `Guards/ProveedoresGuard.php` |
| Pagos (canal según la forma de pago, referencia, comprobante, tarjeta) | `Domain/Compras/Guards/DineroGuard.php`, `Reglas.php` |
| Permisos («Su rol no tiene permiso para …») | `app/Dga/Policy/Policy.php` |
| Errores de base de datos traducidos (duplicado, referencia inválida, valor largo…) | `Dga\Db::traducir()` |
| Filtros/consultas REST inválidos | `Dga\Rest\Consulta.php` |
| Login y sesión («Usuario o contraseña incorrectos.», «Sesión cerrada.») | `Dga\Auth\Auth.php`, `Jwt.php` |
| Archivos (extensión, tamaño, duplicado) | `Dga\Storage\Storage.php` |
| 404/405/413/429/500 genéricos | `App\Exceptions\ErroresApi.php`, `Dga\Errors\ApiError.php` |
| Triggers de la base (40+9+1) | `database/sql/m004_triggers.sql`, `m201_compras_triggers.sql`, `m203_compras_proveedores_triggers.sql` (`SIGNAL … MESSAGE_TEXT`, máx. 128 caracteres) |
| Red/tiempo agotado, «no es JSON», «La aplicación no está configurada» | **front**: `quasar-app/src/lib/apiClient.js`, `auth.js` |
| Validaciones y avisos que aparecen *antes* de llamar al servidor | **front**: `quasar-app/src/lib/**` y los `.vue` |

**Los mensajes de negocio son contrato**: el front (y las pruebas) los comparan o los muestran. Cambiar la redacción es seguro solo si ninguna prueba ni pantalla depende del texto exacto: busque el texto con `grep -rn "texto" tests ../quasar-app/src` antes de editarlo.

### 3.12 Agregar una tarea programada

En `routes/console.php` (el único cron del servidor llama a `schedule:run` cada minuto):
```php
Schedule::command('dga:intentos-borrado')->everyFiveMinutes()->withoutOverlapping(10);      // ya existe
Schedule::command('dga:enviar-correos --con-intentos-borrado')->everyMinute()->withoutOverlapping(10);   // ya existe
```
Comando nuevo: `php artisan make:command DgaMiTarea` (en `app/Console/Commands/`, se descubre solo; nombre `dga:...`). Si escribe datos, fije el actor (`Audit::fijarActor($db, Ctx::sistema($db, $cfg, 'Mi tarea'))`), use `Writer`, y devuelva `0` en éxito.
Verifique con `php artisan schedule:list`. Un comando que **borre** datos no es aceptable en esta plataforma.

### 3.13 Triggers opcionales (agregar o corregir uno)

Los triggers son la segunda barrera. Un archivo `database/sql/m3xx_algo_triggers.sql` con `DELIMITER $$`, `DROP TRIGGER IF EXISTS …$$` y `CREATE TRIGGER …$$` (idempotente) + una migración que llame `MigracionSql::aplicarTriggers('…')`.
`dga:triggers` los instala/reinstala **todos** los `m*_triggers.sql` (50 hoy), `dga:triggers --estado` dice cuáles faltan, y `dga:diagnostico` avisa. Recuerde que el servidor puede **no permitir** triggers (1419): nunca haga que una regla **solo** exista como trigger.
Mensajes de `SIGNAL`: 128 caracteres máx.; `45001` → HTTP 403, `45000/45002` → 400.

### 3.14 Agregar un rol nuevo (ejemplo real: `cuentas_por_pagar`)

Un rol nuevo toca varios archivos; si se olvida uno, el síntoma suele ser un 403 inesperado o una pantalla vacía. Esta es la lista con la que se agregó **«Cuentas por pagar»** (`cuentas_por_pagar`), que paga las compras por transferencia o tarjeta:

**Base de datos (migración nueva; en el ejemplo, `m202_compras_proveedores.sql`).**
1. El CHECK de `profiles.role`: `ALTER TABLE profiles DROP CONSTRAINT profiles_role_check;` y volver a crearlo con la lista **completa** de roles. Si el rol también es «rol de proceso» del directorio (recibe avisos), lo mismo con `cmp_participantes_roles_ck` (lista JSON de roles de participante).
   Verifique el nombre real del CHECK con `SHOW CREATE TABLE profiles;` (MySQL 8 y MariaDB 10.6 aceptan `DROP CONSTRAINT nombre`). Los `ALTER` **no son re-ejecutables**: los controla la tabla `migrations`.

**Backend.**
2. `config/dga_politicas.php`: agregue el rol a `'roles'`, a las listas compartidas que le correspondan (`$TODOS_CMP`, `$CMP_LECT_PARTIDAS`) y a las reglas **por tabla** que deba leer o escribir (en el ejemplo: lee `cmp_requisiciones`, `cmp_partidas`, `cmp_historial`, `cmp_dinero`, `cmp_aprobaciones`, `cmp_compras`, `cmp_proveedores`; **no** lee `cmp_cotizaciones` ni `cmp_tokens`; inserta en `cmp_dinero` solo `transferencia` y `pago_tarjeta`).
   Un rol que no aparece en una tabla recibe 403. Recuerde que `select` filtra filas, no columnas (H4/H6 en `SEGURIDAD.md`).
3. `app/Console/Commands/DgaUsuario.php`: constante `ROLES` (si falta, `dga:usuario crear --rol=…` lo rechaza).
4. Reglas de Compras: `Reglas::ROLES_POR_ESTADO` / `Reglas::rolPuedeEstado()` (quién lleva la requisición a cada estado; en el ejemplo, `fondeada` se rutea por la forma de pago) y `RequisicionesGuard::COLUMNAS_POR_ROL` (las columnas que ese rol puede cambiar; el ejemplo solo `estado` y `updated_at`).
   Si el rol solo debe asignarlo Dirección, agréguelo a `ParticipantesGuard::CRITICOS` (así Talento no lo asigna).
5. Archivos: si el rol sube comprobantes, agréguelo a `roles_subida` del bucket en `config/dga.php` (§3.8). Sin eso, la subida da 403 aunque la política de la tabla lo permita.
6. Avisos por correo: `Notificador::rol($db, $folio, 'cuentas_por_pagar', asunto, html, 'pago_pendiente')` en `Servicios/Autorizacion.php` (autorización por liga) **y** su espejo en `quasar-app/src/lib/compras/outbox.js` (autorización desde la app). Un tipo de correo nuevo se documenta en el comentario de `Correo/Outbox.php`.
7. `dga:diagnostico` (`DgaDiagnostico::datos`): una revisión que avise si no hay cuenta o participante del rol (en el ejemplo: «Cuentas por pagar incompleto…»).
8. `database/semilla_participantes.ejemplo.sql`: agregue el rol a la lista del encabezado y un participante de ejemplo (`@ejemplo.mx`). Los correos reales **nunca** van al repositorio.

**Front** (`quasar-app/src`, ver §3.4 sobre las reglas espejo).
9. `lib/auth.js` (tipo `Role`, etiquetas `ROLE_LABELS`, usuario demo), `lib/perfiles.js` (`ROLES_ORDEN` y la descripción del rol en el Directorio) y **`lib/access.js`**: qué menú ve, su Inicio, sus pestañas de la requisición, qué tablas no se piden a la API (`canReadTabla`, lista `TABLAS_SIN_LECTURA`: si el nuevo rol recibe 403 en una tabla, se agrega ahí para que el front no la pida) y las funciones `canXxx` de cada acción. Cambiar la política del backend no cambia menús ni botones.

**Pruebas.**
10. `tests/lib/harness.mjs` (`ROLES`: el harness crea un usuario por rol) y `tests/lib/matriz.mjs` (matriz de permisos esperados; el rol nuevo no existe en el Postgres de referencia, por eso hay una constante `ROL_NUEVO`). Agregue casos al archivo de su módulo (en el ejemplo, el grupo «rol cuentas_por_pagar» de `t29`).
11. Documentación: `ARQUITECTURA.md` (§7 roles), `DEPLOY_HOSTINGER.md` (paso 15: tabla de roles y cómo crear la cuenta), `quasar-app/DEPLOY.md` §2 y `LEEME_PRIMERO.md`.

Después: `php artisan migrate --force`, `php artisan dga:generar-instalador` y `node tests/run-all.mjs t03 t29` (más las vecinas).

### 3.15 Agregar una compuerta de estado (ejemplo real: el proveedor del catálogo)

Una **compuerta** es un requisito de datos para **entrar** a un estado de la requisición («no puede pasar a *En autorización* si no hay proveedor registrado»). Vive en un solo lugar del backend: `Reglas::requisitosEstado($db, $folio, $a)`, un `case` por estado que devuelve el **texto del problema** (o `null` si se cumple). Lo llama `RequisicionesGuard` al cambiar de estado, así que vale para REST y para las RPC.
Modelo real: el `case 'en_autorizacion'` llama a `Proveedores::problemaParaAutorizacion($db, $folio)` (`app/Dga/Domain/Compras/Proveedores.php`).

1. **La lógica va en una clase de dominio**, no dentro del `switch`: una función que consulta con `$db` (parametrizado) y regresa `?string`. En el ejemplo comprueba que `proveedor_id` exista, esté **activo**, tenga los datos **completos** para su tipo y forma de pago, y que tipo y forma de pago sean **coherentes**.
2. **Llámela desde `requisitosEstado`** (como se hizo con `Reglas::problemaCotizaciones`, §3.17), en el orden en que quiere que el usuario vea el primer problema (la del proveedor va después de «partidas» y «cotización ganadora», y antes de «aprobador elegible»).
3. **El mensaje es contrato:** definalo como constante pública (`Proveedores::MSG_REGISTRAR`: «Registra al proveedor elegido en el catálogo (razón social, RFC, dirección fiscal, CP y CLABE si es transferencia) antes de pedir la autorización.»; el detalle de qué dato falta se le agrega). El front **repite el texto exacto** en `quasar-app/src/lib/compras/proveedores.js` (`MSG_PROVEEDOR_INCOMPLETO`).
4. **Espejo en el front:** `motivoProveedorIncompleto(req)` (mismo archivo) lo usan `aprobaciones.js` (al pedir la autorización) y el cotizador, y la pantalla lo muestra como el motivo del botón deshabilitado (`ReqProveedor.vue`, dentro de la pestaña Autorización). El backend manda; el front solo evita el viaje.
5. **Candado de lo que la compuerta revisó** (si aplica): `RequisicionesGuard::beforeUpdate` impide cambiar `proveedor_id` y `forma_pago` fuera de `recibida` y `en_cotizacion`. Para corregir, la requisición regresa a cotización y se vuelve a pedir la autorización: Finanzas aprobó **a ese proveedor y por ese canal de pago**.
6. **La compuerta se evalúa al ENTRAR al estado.** Lo que ya estaba dentro (requisiciones antiguas en `en_autorizacion`) no se bloquea retroactivamente; documente ese efecto al desplegar.
7. **Pruebas** (`t29`, grupos «compuerta» e «inmutabilidad»): el caso rechazado (sin proveedor, dado de baja, incompleto, forma de pago incoherente) **y** el permitido, y que un rechazo **no deje cambios** (la transacción se revierte).

### 3.16 Extender el catálogo de proveedores y los datos de un pago

**Una columna nueva en `cmp_proveedores`** (p. ej. `correo_cobranza`): siga §3.1 y además:
1. **Migración nueva** (no edite `m202`), con el CHECK de formato si lo necesita, y `dga:generar-instalador`.
2. **`config/dga_politicas.php` → `cmp_proveedores`**: la regla de `update` de `adquisiciones` enumera las `columnas` que puede cambiar en un proveedor existente (`nombre_comercial`, `direccion_fiscal`, `cp`, `notas` y las de auditoría). Una columna **nueva** que Adquisiciones no deba tocar **se queda fuera** de esa lista; si sí debe poder editarla, agréguela ahí **y** quítela de `RESERVADAS_A_PAGOS` en `ProveedoresGuard` si estuviera.
   Los datos que definen **a quién y cómo se paga** (razón social, RFC, CLABE, tipo, forma de pago, baja) son de `cuentas_por_pagar`, `finanzas` y `admin`: no los abra a Adquisiciones sin decisión de Finanzas/Dirección por escrito (separación de funciones, `SEGURIDAD.md`).
3. **`Proveedores.php`** (`faltantes()`, validadores) y **`ProveedoresGuard`** (`normalizar()`, `validar()`): la regla de formato y de obligatoriedad por tipo/forma de pago. El mensaje, en español y con punto final.
4. **Front**: `quasar-app/src/lib/compras/proveedores.js` (espejo de las validaciones, `erroresProveedor`, mapeo snake_case ↔ camelCase), `ProveedorForm.vue` y `ProveedoresPage.vue`. Si la columna es sensible (como la CLABE), decida quién la ve completa (`canViewClabe` en `access.js`) y recuerde que **la API la entrega a todo rol que lee la tabla** (H4).
5. **Liga pública y correos:** `Autorizacion::proveedorParaLiga` arma lo que ve quien abre una liga (nombre comercial, razón social, RFC, tipo, forma de pago y destino). **No agregue datos bancarios ni fiscales ahí:** una liga es un token portable y los correos tampoco los llevan.
6. **Trigger de borrado** (`m203`): `trg_bd_cmp_proveedores` copia al registro del intento solo algunas columnas y **omite la CLABE a propósito**. Si cambia el trigger, hágalo con una migración `*_triggers.sql` nueva y no la agregue al resumen.
7. **Bitácora:** automática (`Writer`): la CLABE y el RFC quedan con antes/después. Un campo secreto nuevo debe llamarse con `token`, `secret`, `password` o `hash` para que **no** se registre en la bitácora.
8. Prueba en `t29` (permitido por rol, rechazado, y que la bitácora lo registre).

**Los datos de un pago (`cmp_dinero`).** La columna **`cmp_dinero.referencia`** (`VARCHAR(100)`) guarda el folio o la clave de rastreo de una **transferencia**, o **exactamente los 4 últimos dígitos** de una **tarjeta** (`pago_tarjeta`); es obligatoria, junto con el comprobante (`archivo_url`), en esos dos tipos. `folio_caja_chica` queda solo para el efectivo de Tesorería (movimientos de transferencia anteriores a esta versión conservan su referencia ahí y la pantalla los muestra igual).
Las reglas están en `Guards/DineroGuard.php`: el tipo de movimiento debe corresponder a la forma de pago de la requisición (`Reglas::tipoDePago`); no se acepta un número de tarjeta completo (ni escondido en `notas`, `receptor` o `familia_gasto`: se revisa por formato y suma de Luhn). `cmp_dinero` es de solo inserción: un pago mal capturado **no se edita**; se corrige con otro movimiento y queda la bitácora.
Para **agregar otra forma de pago** (p. ej. «cheque»): amplíe los CHECK de `cmp_requisiciones.forma_pago`, `cmp_proveedores.forma_pago` (y su coherencia con `tipo`) y `cmp_dinero.tipo` en una migración nueva; `Proveedores::FORMAS_PAGO` y `coherente()`; `Reglas::areaDePago()`, `tipoDePago()` y `requisitosEstado('fondeada')`; el `match` de `DineroGuard`; la política de `cmp_dinero`; los avisos de `Autorizacion.php` y `outbox.js`; y el front (`dinero.js`, `ReqDinero.vue`, etiquetas). Es un cambio de contrato: avise a Finanzas.

### 3.17 Reglas de cotización: compra menor y tres cotizaciones (ejemplos reales: `m204`, `m205` y `CotizacionesGuard`)

Decisión de Desarrollo Organizacional para Finanzas/Dirección, en dos tiempos. `m204`: **compras menores a $100** que requieren la autorización de Finanzas pero **no cotización**, solo el registro del proveedor y el precio de cada partida. `m205` (la regla vigente, que **reemplazó** el «mínimo una cotización para todo» que había dejado `m204`): **menos de $1,000 basta 1 cotización; desde $1,000 (incluido) se exigen 3 cotizaciones completas de 3 proveedores distintos, salvo una excepción documentada** (`especializado`, `adjudicacion_directa` instruida por `ceo`/`dga`, o `urgencia`; justificación de 15 caracteres o más; con excepción basta 1). Es también el modelo de técnicas que se repiten: una migración mixta, un guard que envuelve a otro y reglas de monto que viven en una compuerta.

**1. La migración mixta** (`database/sql/m204_compras_compra_menor.sql` + `database/migrations/2026_10_01_000011_m204_compras_compra_menor.php`, que solo llama `MigracionSql::aplicar('m204_compras_compra_menor.sql')`). Tres sentencias de naturaleza distinta en un mismo archivo:
```sql
-- (a) ALTER: NO es re-ejecutable; lo controla la tabla `migrations` de Laravel (o el instalador SQL, que la llena).
ALTER TABLE `cmp_cotizaciones` ADD COLUMN `es_registro` TINYINT(1) NOT NULL DEFAULT 0 AFTER `elegida`;

-- (b) UPDATE condicionado: cambia el valor de fábrica SOLO si todavía es el de fábrica (3). Si Finanzas ya lo cambió, no se pisa.
UPDATE `cmp_config` SET `valor` = '1' WHERE `clave` = 'cotizaciones_minimas' AND CAST(`valor` AS CHAR) = '3';

-- (c) INSERT idempotente: parámetro nuevo; si ya existe, no hace nada (re-ejecutable).
INSERT INTO `cmp_config` (`clave`, `valor`, `descripcion`) VALUES ('umbral_sin_cotizacion', '100', '…')
ON DUPLICATE KEY UPDATE `clave` = `clave`;
```
Consecuencias: (i) **no** reimporte `install_completo.sql` sobre una base ya instalada: el `ALTER` fallaría; para actualizar use `php artisan migrate --force` (`DEPLOY_HOSTINGER.md` §16.2 y §16.3); (ii) los instaladores se **regeneran** con `php artisan dga:generar-instalador` (la PARTE A queda con 9 migraciones y la B con 3; `m204` y `m205` no son de triggers); (iii) `cmp_config` pasa de 17 a **18** claves y `t01` verifica los conteos (12 migraciones; 42 tablas y 50 triggers no cambian); (iv) el `UPDATE` de las descripciones es seguro de repetir y **no** toca los valores.

**2. Un guard que envuelve a otro.** `cmp_cotizaciones` ya tenía el `BloqueoGuard` (cotizaciones congeladas fuera de «recibida/en_cotización»). En lugar de modificarlo, `CotizacionesGuard` (`Domain/Compras/Guards/`) **lo contiene y lo llama primero**, y después aplica sus reglas; en `Domain/Compras/registro.php` reemplaza al `BloqueoGuard` **solo** para `cmp_cotizaciones` (`cmp_partidas` y `cmp_cotizacion_items` siguen con `BloqueoGuard`). Reglas del guard: una sola cotización de registro **activa** por requisición, y el registro es **excluyente** con las cotizaciones normales activas, en ambos sentidos (descartar —`activo = 0`— la que estorba; nada se borra). Una cotización descartada no cuenta. Antes de contar, el guard bloquea la fila de la requisición (`SELECT … FOR UPDATE`) para que dos altas simultáneas no se pisen. Los mensajes son contrato (viven en el guard y en `Reglas::problemaRegistro`).

**3. La regla de monto vive en la compuerta, no en el guard.** El precio de cada partida se captura **después** de crear la cotización, así que al crearla todavía no se puede juzgar el monto. Por eso el control del umbral está en `Reglas::requisitosEstado('en_autorizacion')` → `Reglas::problemaRegistro($db, $folio, $monto)` (receta de compuerta: §3.15): el monto de la cotización elegida (total comparable, IVA incluido) debe ser **estrictamente menor** a `umbral_sin_cotizacion` (se compara a centavos con `Dec::cmp`; $100.00 **no** pasa, $99.99 sí), todas las partidas deben tener precio y no puede haber cotizaciones normales activas. El texto del umbral sale de `Reglas::umbralSinCotizacionTexto()` («$100» si es entero, «$250.50» si no), así que si Finanzas cambia el umbral los mensajes y la leyenda lo reflejan solos.

**4. Lo que lee Finanzas.** `cmp_ver_para_aprobar` (`Servicios/Autorizacion.php`) agrega `esRegistro` a cada cotización y `umbralSinCotizacion` a la raíz. El correo de respaldo del backend y el aviso a Dirección llevan la leyenda con `Plantillas::leyendaCompraMenorHtml()`; el **correo de autorización lo arma el front** (`quasar-app/src/lib/compras/outbox.js`, que repite la leyenda «Compra menor (menos de $100): sin cotización, solo registro»). La elección del registro como ganadora la hace la app (`CompraMenorForm.vue`); el servidor solo exige que haya una cotización elegida.

**5. Reglas espejo en el front** (el servidor manda): `quasar-app/src/lib/compras/cotizaciones.js` (`esCompraMenor`, `mensajeRegistroExcedido`, `leyendaCompraMenor`, alta y edición del registro), `config.js` (claves `umbralSinCotizacion` y `cotizacionesMinimas`), `CompraMenorForm.vue`, `ReqAutorizacion.vue`, `AprobarPage` y `ReglasTab.vue` (edita el umbral nuevo). Pruebas del front: `npm run test:compras` y `npm run test:api`.

**6. Pruebas de la compra menor.** `tests/t33-compras-compra-menor.mjs`: valores de fábrica con `migrate` limpio y con el instalador; que el `UPDATE` no pise un mínimo ya cambiado; 99.99 sí / 100.00 no; IVA sumado; precio en todas las partidas; umbral leído de `cmp_config`; exclusión mutua; `es_registro` solo para Adquisiciones y `admin`; congelado desde la autorización; `esRegistro` en la RPC pública y leyenda con el umbral real. `t27` (diferencial) quita los campos nuevos antes de comparar con Postgres (§4.1).

### Receta: la regla de tres cotizaciones y su excepción (`m205`)

**7. La migración** (`database/sql/m205_compras_tres_cotizaciones.sql` + `database/migrations/2026_10_01_000012_m205_compras_tres_cotizaciones.php`): mismas tres técnicas que `m204`.
```sql
-- (a) Columnas nuevas con CHECK (ALTER: no re-ejecutable; lo controla la tabla `migrations`).
ALTER TABLE `cmp_requisiciones` ADD COLUMN `excepcion_tipo` VARCHAR(30) NULL DEFAULT NULL AFTER `excepcion_cotizaciones`;
ALTER TABLE `cmp_requisiciones` ADD COLUMN `excepcion_instruida_por` VARCHAR(10) NULL DEFAULT NULL AFTER `excepcion_tipo`;
ALTER TABLE `cmp_requisiciones` ADD CONSTRAINT `cmp_requisiciones_excepcion_tipo_check` CHECK ((excepcion_tipo IS NULL OR excepcion_tipo IN ('especializado', 'adjudicacion_directa', 'urgencia')));
-- … y un CHECK de coherencia: «instruida_por» lleno si y solo si el tipo es 'adjudicacion_directa'.

-- (b) UPDATE condicionado: solo si el parámetro sigue en el valor de fábrica anterior (si Finanzas lo cambió, no se pisa).
UPDATE `cmp_config` SET `valor` = '3' WHERE `clave` = 'cotizaciones_minimas' AND CAST(`valor` AS CHAR) = '1';
UPDATE `cmp_config` SET `valor` = '1000' WHERE `clave` = 'umbral_cotizacion_simple' AND CAST(`valor` AS CHAR) = '2000';
```
La justificación **no** lleva columna nueva: sigue en `cmp_requisiciones.excepcion_cotizaciones`. Tras la migración corra `php artisan dga:generar-instalador` (la PARTE A queda con 9 migraciones).

**8. La regla en el servidor.** `Reglas::problemaCotizaciones($db, $folio, $monto)`, llamada desde `requisitosEstado('en_autorizacion')` justo después de `problemaRegistro` (receta de compuerta: §3.15). Helpers: `cotizacionesCompletas` (cotizaciones activas, que no son registro, con precio en todas las partidas, de proveedores distintos según `claveProveedor`: sin mayúsculas, acentos ni espacios sobrantes), `cotizacionesRequeridas` (0 si es registro; 1 bajo el umbral; `cotizaciones_minimas` desde el umbral), `problemaExcepcion` (tipo del catálogo, «instruida por» si es adjudicación directa, justificación de 15 caracteres o más) y `excepcionAplicada` (¿la compra va amparada en una excepción?). La comparación con el umbral es **estricta**: `Dec::cmp($monto, $umbral, 2) < 0` basta 1; igual o mayor exige el mínimo. `RequisicionesGuard` congela `excepcion_tipo`, `excepcion_instruida_por` y `excepcion_cotizaciones` fuera de `recibida`/`en_cotizacion` (tipo y justificación se guardan **juntos** en el mismo `PATCH`; si el tipo no es adjudicación directa, `excepcion_instruida_por` se limpia).

**9. El aviso a Dirección.** `Autorizacion::avisarExcepcionCotizaciones($ctx, $folio)`, llamado desde `Autorizacion::solicitar` (la RPC `cmp_solicitar_autorizacion`) junto a `avisarDireccion`. Una vez por envío (compara contra `Reglas::desdeAutorizacion`), solo participantes **activos** con rol `direccion`, tipo `aviso_excepcion_cotizaciones`, sin token. Lo que ve Finanzas: `cmp_ver_para_aprobar` agrega `excepcionCotizaciones {tipo, instruidaPor, justificacion}` (o `null`), `cotizacionesCompletas`, `cotizacionesRequeridas` y `umbralCotizacionSimple`; la leyenda de correos la arma `Plantillas::leyendaExcepcionHtml`.

**10. Espejo en el front** (el servidor manda): `quasar-app/src/lib/compras/tipos.js` (`EXCEPCION_TIPO_LABEL`, `INSTRUIDA_POR_LABEL`, `EXCEPCION_JUSTIFICACION_MIN`), `cotizaciones.js`, `requisiciones.js` (candado `MSG_EXCEPCION_CONGELADA`), `aprobaciones.js` y `outbox.js` (el aviso en modo local y la leyenda del correo de autorización), `ExcepcionCotizaciones.vue` y `CotizadorHoja.vue` (el bloque «Excepción de cotizaciones» y el bloqueo de «Enviar a autorización»), `ReglasTab.vue` (etiquetas de los dos umbrales). Pruebas del front: `npm run test:compras` y `npm run test:api`.

**11. Pruebas.** `tests/t34-compras-tres-cotizaciones.mjs` (148 verificaciones): valores de fábrica con `migrate` limpio y con el instalador; el `UPDATE` no pisa valores ya cambiados; 999.99 pasa con 1 cotización y 1,000.00 no; proveedores iguales con otro formato cuentan como uno; cotización incompleta no cuenta; IVA sumado al monto; los tres tipos de excepción y sus rechazos (justificación corta, sin «instruida por»); congelada desde la autorización; quién la escribe; umbral y mínimo leídos de `cmp_config`; la compra menor sigue igual; RPC y correo con la excepción; seguimiento público sin rastro; aviso a Dirección (una vez por envío, ausente con 3 cotizaciones o bajo $1,000).

**Cómo agregar un tipo de excepción nuevo** (p. ej. `garantia`, hipotético: no existe). Sin tocar migraciones ya aplicadas: (1) migración nueva (`m206_…`, `m3xx` o la que corresponda) que reemplace el CHECK, como hizo `m202` con otros (`ALTER TABLE cmp_requisiciones DROP CONSTRAINT cmp_requisiciones_excepcion_tipo_check;` y `ADD CONSTRAINT` con la lista ampliada); si el tipo exige que se indique quién lo instruyó, ajuste también el CHECK de coherencia; (2) `Reglas::EXCEPCIONES` (clave y etiqueta) y, si hace falta, la lógica de `problemaExcepcion`; el texto del mensaje de rechazo de `problemaCotizaciones` y de `problemaExcepcion` enumera los tipos: actualícelo (es contrato con el front); (3) `Plantillas::leyendaExcepcionHtml` (la etiqueta sale de `Reglas::EXCEPCIONES`); (4) front: `EXCEPCION_TIPO_LABEL` en `tipos.js`, `ExcepcionCotizaciones.vue` y los mensajes; (5) `dga:generar-instalador`, `t34` (el caso nuevo y los conteos de `t01` si cambian) y estos documentos.

**Si Finanzas cambia las reglas.** El **mínimo de cotizaciones** (`cotizaciones_minimas`), el **umbral de 1 contra 3 cotizaciones** (`umbral_cotizacion_simple`) y el **umbral de compra menor** (`umbral_sin_cotizacion`): **sin código**, desde la app (Directorio → Reglas; solo `admin`; queda en la bitácora). El servidor los lee de `cmp_config` en cada validación y los mensajes y leyendas toman el valor real. Recuerde que el umbral es «menor a» **estricto** (con 1000: $999.99 basta 1; $1,000.00 exige el mínimo). Si Finanzas pide agregar o quitar un **tipo de excepción**, o cambiar quién puede instruir una adjudicación directa (`ceo`, `dga`), es un cambio de código (receta de arriba) y requiere decisión por escrito.

### 3.18 Directorio: quién administra a quién (ejemplo real: `adquisiciones` y los solicitantes, `ParticipantesGuard`, sin migración)

Cuando un rol debe administrar **solo a algunas personas** del Directorio, se combinan dos piezas (sin migración):
1. **La política** (`config/dga_politicas.php`, `cmp_participantes`): qué roles pueden `insert` y `update` (sin `delete`: una baja es `activo = 0` con motivo). Hoy `insert` y `update` = `admin`, `talento`, `capturista`, `adquisiciones` y (Fase 1) `mantenimiento`; `select` = los ocho roles con acceso a Compras. Sin política que lo permita, la API contesta 403 antes de llegar al guard.
2. **El guard** (`Domain/Compras/Guards/ParticipantesGuard.php`): decide *qué filas*. Para `adquisiciones`, los roles **nuevos y los viejos** de la fila deben ser exactamente `['solicitante']` (`soloSolicitante`: ni otros roles, ni arreglo vacío) y, si no, `ApiError::regla('Adquisiciones solo administra a los solicitantes (líderes de área); los demás perfiles los administra Dirección, Talento o Soporte.')` (HTTP 400). Después aplica las reservas de siempre: los roles críticos (`CRITICOS`: finanzas, tesoreria, cuentas_por_pagar, direccion, ceo, comprador) y el `tope_aprobacion` solo los cambia `admin`. Los procesos sin sesión (consola, cron) no tienen restricción. **El mensaje es contrato con el front** (`MSG_ADQUISICIONES_SOLO_SOLICITANTES` en `access.js` y `AVISO_ADQUISICIONES_SOLO_SOLICITANTES` en `directorioUtils.js`): si lo cambia, cámbielo en el guard, en `access.js`, en `directorioUtils.js` y en `t35`.
3. **El front** debe decir lo mismo para no ofrecer lo que el servidor rechaza: `canManageDirectorio`, `canManageParticipante(rol, persona)`, `rolesAsignables(rol, todos)` y `canAssignRoles` en `quasar-app/src/lib/access.js`; `DirectorioTab.vue` (solo lectura con explicación), `ParticipanteModal.vue` (roles asignables) e `ImportarCsvModal.vue` con `clasificarFilaCsv` (`directorioUtils.js`: la fila con otro rol no se importa y dice por qué; el resto sí).

**Matriz resultante** (detalle en `ARQUITECTURA.md` §9.3): `admin` todo; `talento` y `capturista` a todos menos roles críticos y tope; `adquisiciones` solo solicitantes; `mantenimiento` solo colaboradores (roles `[]` o `['solicitante']`; `soloColaborador` en el guard; mensaje «Mantenimiento solo administra a colaboradores y solicitantes…»); los demás roles, nada (403).

**Para ampliar o recortar** quién administra a quién: ajuste la política (lista de roles), el guard (condición por rol), `access.js`/`directorioUtils.js` y `t35` en el mismo cambio; no hay migración. **Prueba.** `tests/t35-participantes-adquisiciones.mjs` (96 verificaciones): Adquisiciones da de alta, edita, cambia de sucursal, da de baja y reactiva a un solicitante; **no** puede tocar a quien tenga infraestructura, mantenimiento, talento, auditor, finanzas o comprador, ni agregar o quitar roles, ni el tope; correo duplicado (409); bitácora a nombre de quien lo hizo; los demás roles igual (403/401); `admin`, `talento` y `capturista` conservan lo que podían. **Casilla de prueba manual** (en pantalla, con datos de ejemplo `@ejemplo.mx`): con la cuenta de Adquisiciones dar de alta un solicitante, verlo en `/compras/nueva`, cambiarle la sucursal, desactivarlo y reactivarlo; y comprobar que **no** puede editar a una persona de Finanzas (solo lectura; por la API, 400).

### 3.19 Interruptor de módulos: apagar o encender Compras (ejemplo real: `DGA_MODULO_COMPRAS`)

Para que un módulo entero pueda quedar «construido pero apagado» sin borrarlo:
1. **Variable en `.env`** y su lectura en `config/dga.php` (`modulos.compras.activo`, por omisión `true` para no cambiar instalaciones existentes). Documéntela en `.env.example`.
2. **Reglas** en `Dga\Modulos` (`comprasActivo`, `bloqueaRest`, `bloqueaRpc`) y **compuerta** en el middleware `App\Http\Middleware\ModuloCompras` (rutas `rest/*` y `rpc/*`): con el módulo apagado responde 503 `modulo_inactivo` antes del controlador. La **lista de lo bloqueado vive solo en `config/dga.php`**: `tablas_escritura` (POST/PATCH), `rpc_prefijos` (`cmp_`), `rpc_extra` y `rpc_permitidas` (excepciones). Una RPC `cmp_*` nueva queda bloqueada sola; si debe seguir viva con Compras apagado, agréguela a `rpc_permitidas`.
3. **Lo que nunca se bloquea:** Directorio (`cmp_participantes`), `cmp_config`, `cmp_notificaciones` y el emisor, `inv_*`, auth y storage. Si agrega una tabla que Compras escribe, agréguela a `tablas_escritura`.
4. **Publicación:** `GET /api/salud` (`SaludController`) devuelve `modulos.compras`; el front lo lee en `quasar-app/src/lib/modulos.js` y oculta menús, rutas y tarjetas (`comprasActivo()` en `access.js`). En modo demo el interruptor es `VITE_MODULO_COMPRAS`.
5. **Diagnóstico:** `dga:diagnostico` informa ACTIVO/APAGADO y, apagado, omite las revisiones de Finanzas y Cuentas por pagar.
6. **Prueba:** `tests/t38-modulo-compras-apagado.mjs` (el apagado se fuerza con `configExtra` → `DGA_CONFIG_OVERRIDE`). **Encender de nuevo:** `DGA_MODULO_COMPRAS=true` y `php artisan config:clear`; sin migración.

### 3.20 Árbol de ubicaciones, responsable ligado al Directorio y baja de personal (ejemplos reales: `m103`, `m104`, `m105`)

Tres migraciones de la Fase 1 que sirven de ejemplo de «columna + guard + política + front»:
- **`m103` árbol** (`inv_ubicaciones`): `padre_id` autorreferenciada (FK sin `CASCADE`), `codigo`, `notas`, `orden`, `motivo_baja`; el `CHECK` de `tipo` se reemplaza (`DROP CONSTRAINT` + `ADD CONSTRAINT`). Las filas existentes reciben una fecha fija en `created_at`/`updated_at` para que `migrate` y `install_completo.sql` dejen los mismos datos. Reglas en `UbicacionesGuard` (tipos de raíz/hijo, profundidad 6, ciclos, hermanos únicos con `Nombres::clave`, baja con motivo y sin contenido, `lat`/`lng` solo en raíces). La ruta completa sale de `RutaUbicacion::de()` y la usa la RPC pública `verificar_*` (`ubicacion_ruta`). Si cambia la profundidad máxima: `PROFUNDIDAD_MAX`, el texto del mensaje, el front (`gestionUbicaciones.js`) y `t36`.
- **`m104` responsable:** `responsable_id` en `inv_equipos` e `inv_responsivas` (FK a `cmp_participantes`). `EquiposResponsableGuard` exige persona existente y activa **al asignar o cambiar de responsable** (para no bloquear ediciones de equipos cuyo responsable ya se dio de baja) y sincroniza nombre y puesto; el texto legado sigue siendo válido. `ParticipantesBajaGuard` (sobre `cmp_participantes`) es el candado de baja: sin excepción para roles con sesión; consola y cron exentos (`$ctx->actorId === null`). `DgaUsuario::advertirEquiposPendientes` solo advierte.
- **`m105` cargos:** columnas de cobro en `inv_cargos_perdida` y dos claves de `cmp_config` con `INSERT … ON DUPLICATE KEY` (re-ejecutable). `CargosPerdidaGuard` aplica quién cambia qué (`valor_calculado` inmutable; `estado_cobro` y `valor_cobrado` solo `admin`/`talento`; reabrir solo `admin`; motivo para `condonado`/`recuperado`) y encola el aviso `aviso_baja_equipos_no_devueltos` (`Plantillas::avisoBajaEquiposHtml`, `Outbox::encolar`) al primer cargo de una baja. La política de `talento` sobre esa tabla va **por columnas**. Para agregar un estado de cobro: `CHECK` en una migración nueva, `CargosPerdidaGuard::ESTADOS`, `access.js`/`bajasAdeudo.js` y `t37`.
- **Pasos comunes:** migración nueva (nunca editar `m103`–`m105`), `php artisan dga:generar-instalador`, política en `config/dga_politicas.php`, guard en `registro.php`, espejo en `access.js`, mensajes en español (contrato con el front) y prueba (`t36`, `t37`). Detalle: `ARQUITECTURA.md` §9.5 y §9.6.

## 4. Pruebas

### 4.1 Qué hay y qué necesita
31 archivos `tests/t01…t38` (cifra de la última corrida completa: `../LEEME_PRIMERO.md`, «Estado de las pruebas»; Fase 1 «solo inventario»: `t36` árbol de ubicaciones, `t37` responsable y baja de personal, `t38` interruptor de Compras; migraciones, auth, permisos, REST, «nada se borra», storage, RPC/guards, límite de tasa, textos largos, Inventario `t10–t13`, Compras `t21–t29`, `t33` y `t34`, correo `t30–t31`, seguridad `t32`, Directorio `t35`). **`t29-compras-proveedores.mjs`** (244 verificaciones) cubre el catálogo de proveedores y el ruteo de pagos: permisos por rol, validaciones de RFC/CLABE/CP, RFC único, baja con motivo, «nada se borra», bitácora de cambios de CLABE y RFC, la compuerta, la inmutabilidad, el ruteo Tesorería / Cuentas por pagar (efectivo, transferencia y tarjeta), la liga pública sin CLABE ni dirección y el rol `cuentas_por_pagar`. **`t33-compras-compra-menor.mjs`** (111 verificaciones) cubre la compra menor y **`t34-compras-tres-cotizaciones.mjs`** (148 verificaciones) la regla de tres cotizaciones por monto, la excepción y el aviso a Dirección (§3.17). **`t35-participantes-adquisiciones.mjs`** (96 verificaciones) cubre que Adquisiciones administre solo a los solicitantes del Directorio y a nadie más (§3.18). Todas usan los apoyos de `tests/fixtures/compras-lib.mjs` (`entorno`, `participantes`, `ligar`, `atajos`, `CLABE_OK`) y datos 100 % ficticios (`@ejemplo.mx`).
Son **pruebas de aceptación en Node, sin dependencias de npm**: arrancan un servidor `php -S` real contra un MySQL de pruebas.

Requisitos: **Node 18+** (usa `fetch`, `FormData` y `Blob` nativos), **PHP 8.3** con `vendor/` instalado, el cliente de línea de comandos **`mysql`** y un **servidor MySQL de pruebas** cuyo usuario pueda crear y borrar bases `dga_t_*` y crear triggers.
Variables de entorno (los valores por omisión del harness son de la máquina de desarrollo original —Windows, puerto 3307—; **defínalas siempre**):

```
PHP_BIN  PHP_INI  MYSQL_BIN  MYSQL_HOST  MYSQL_PORT  MYSQL_USER  MYSQL_PASS
```
- **Nunca** apunte estas variables a una base real: cada prueba hace `DROP DATABASE IF EXISTS dga_t_<nombre>` y la vuelve a crear.
- Las pruebas **diferenciales** (`t10`, `t11`, `t12`, `t13`, `t27`) comparan contra el Postgres original ejecutado en PGlite, que **no** va en este repositorio (necesita `@electric-sql/pglite`, la variable `DGA_PGLITE_DIR` y `../supabase/migrations`).
  Lo que el Postgres original **no tiene** hay que quitarlo de la comparación: `t27` borra `esRegistro` (de cada cotización) y `umbralSinCotizacion`, `cotizacionesCompletas`, `cotizacionesRequeridas` y `umbralCotizacionSimple` de la respuesta de `cmp_ver_para_aprobar` antes de comparar (`excepcionCotizaciones` pasó de texto a objeto o `null`; Postgres no la usa), y esos campos nuevos los verifican `t33` y `t34`. Si agrega a una RPC un campo que Postgres no devuelve, haga lo mismo y cúbralo en una prueba propia.
  Sin eso se **omiten** (el resumen las cuenta como «omitidas»): es normal en el paquete entregado a Desarrollo.
- `t30` y `t31` (correo) verifican la integración con el correo de Laravel (`Transporte`, `dga:enviar-correos`) contra un servidor SMTP FALSO incluido en `tests/fixtures/` (no salen correos reales).

### 4.2 Cómo correrlas
```bash
cd backend-laravel
node tests/run-all.mjs t05          # un archivo (t01 … t38; el filtro es una subcadena del nombre: t05, borrado, compras…)
node tests/run-all.mjs              # todas (largo; no lo haga si alguien más usa el mismo MySQL: las bases dga_t_* chocarían)
```
Imprime un resumen por archivo («pasaron / fallaron / omitidas») y `TOTAL`; el código de salida es 1 si algo falló. `VERBOSO=1` imprime también las aserciones que pasan. `PHP_OPCACHE=0` apaga OPcache del servidor de pruebas.
La cifra de la última corrida completa en el equipo de desarrollo está en `../LEEME_PRIMERO.md` («Estado de las pruebas», única fuente). En corridas completas anteriores `t01-migraciones` falló a veces de forma intermitente por el cliente `mysql` de Windows (resultados cortados bajo carga); repetida sola pasó completa. Es la cifra de esa máquina: **confírmela con una corrida completa en su entorno**.

### 4.3 Cómo escribir una nueva
Cree `tests/t40-mi-prueba.mjs` (el nombre debe cumplir `^t\d+.*\.mjs$`; `run-all` las ejecuta en orden alfabético). Estructura (basada en `t05-borrado.mjs`):
```js
import { crearEntorno } from './lib/harness.mjs'
import { Pruebas } from './lib/t.mjs'

export async function correr() {
  const t = new Pruebas('mi-prueba')
  const env = await crearEntorno('mip')            // crea dga_t_mip, migra, crea un usuario por rol y arranca php -S
  try {
    const admin = env.api('admin')                 // login automático (contraseña Prueba-<rol>-123456); env.anon = sin sesión
    t.grupo('alta y lectura de un proveedor')
    t.estado(await admin.post('inv_proveedores', { id: 'pv1', nombre: 'Proveedor Uno' }), 201, 'admin da de alta')
    const r = await admin.get('inv_proveedores', 'id=eq.pv1')
    t.igual(r.json[0].nombre, 'Proveedor Uno', 'se lee igual que se guardó')
    t.estado(await admin.delete('inv_proveedores', 'id=eq.pv1'), 405, 'DELETE no existe')
    t.igual(env.sql("SELECT COUNT(*) c FROM inv_proveedores")[0].c, '1', 'la fila sigue ahí')   // env.sql = SQL directo (mysql CLI)
  } finally {
    await env.detener()                            // detiene PHP y borra la base y los temporales
  }
  return t.resumen()
}
```
- Cliente: `api.get(tabla, 'consulta')`, `api.post(tabla, cuerpo)`, `api.patch(tabla, 'filtro', cuerpo)`, `api.delete(...)`, `api.rpc(nombre, params)`, `api.upload(bucket, ruta, bytes, nombre, mime)`, `api.raw(método, ruta, {json, headers})`; `env.anon`; `env.artisan([...])` (artisan con la configuración de esa prueba); `env.sql('…')`.
- Aserciones: `t.ok(cond, msg)`, `t.igual(real, esperado, msg)`, `t.estado(resp, 200|[200,201], msg)`, `t.omitida(msg)`. Agrupe con `t.grupo('…')`.
- `crearEntorno('nombre', { sinTriggers, configExtra, bootstrapExtra, usuarios, servidor, migrar })`: `configExtra` mezcla ajustes sobre `config('dga')` (vía `DGA_CONFIG_OVERRIDE`); `bootstrapExtra` carga un guard/RPC de prueba (ver `tests/fixtures/bootstrap-extra.php`). Reloj: con `test.permitir_reloj` (activo en el harness) la cabecera `X-DGA-Now` fija la hora.
- El **límite de tasa va apagado** en el harness (todas las llamadas vienen de una IP); `t08` lo prueba. Los correos se prueban con el SMTP falso de `tests/fixtures/`.
- Una prueba nueva debe **fallar antes del cambio y pasar después**. Para cada regla, pruebe tanto el caso permitido como el rechazado, y que el rechazo **no deje cambios** (transacción revertida).

## 5. Convenciones del proyecto

- **PHP**: `declare(strict_types=1);`, PSR-12, clases `final` salvo extensión necesaria, tipos en parámetros y retorno. Nombres de dominio y comentarios **en español** (como en todo el código); identificadores de tablas y columnas, tal como están en la base (snake_case).
- **Estructura**: lógica de reglas en `app/Dga/Domain/<Modulo>/`; los controladores de `app/Http/Controllers/Dga` se mantienen **delgados**; no ponga SQL en controladores.
- **SQL**: **siempre parametrizado** (`$ctx->db->todos('… WHERE id = ?', [$id])`); un identificador dinámico solo pasa por `Db::id()` y solo si viene de una lista blanca. **Nunca** concatene datos del usuario en SQL.
- **Escrituras**: siempre por `Writer` (o REST, que lo usa). No haga `INSERT/UPDATE` a mano desde reglas de negocio: se saltaría guards y bitácora.
- **Errores de negocio**: `ApiError::regla('mensaje en español')`; mensajes completos, con punto final, sin jerga técnica (lo lee un usuario de la planta).
- **Tiempo**: `Clock`. **Dinero**: `DECIMAL` y `Dga\Support\Dec`. **Ids**: `Ids::nuevo()`, `Ids::uuid()`, `Ids::token64()`.
- **Migraciones**: nombre `mNNN_…`, un archivo SQL por migración, sin `down()` real, y **siempre** `php artisan dga:generar-instalador` al terminar; los tres `install_*.sql` se versionan.
- **Comentarios**: explique el *porqué* (regla de negocio, origen en la migración de Postgres si lo hay), no el *qué*.
- **Seguridad**: no registre contraseñas, tokens ni cabeceras en logs (`Dga\Log` no debe recibir esos datos); no devuelva `details` de errores en producción; no agregue rutas fuera de `/api`.
- **Git**: no versione `.env`, `root.local.php`, `storage/app/dga`, `vendor` (si usan Composer en servidor) ni semillas con correos reales (`.gitignore` ya excluye lo primero).

## 6. Lo que NO debe romperse (reglas de oro)

1. **Nada se borra.** No agregue `DELETE`, `TRUNCATE`, `db:wipe`, `migrate:fresh/rollback` ni un `down()` real; no desbloquee `DB::prohibitDestructiveCommands`. Un dato «se da de baja, se cancela o se desactiva» (con motivo). Un intento de borrar se **registra y avisa a Dirección**.
2. **La bitácora es inmutable** (`inv_bitacora`) y los registros de `cmp_aprobaciones`, `cmp_dinero`, `cmp_historial` son de solo inserción. No los modifique ni «corrija» a mano.
3. **Todo SQL parametrizado**; identificadores solo de la lista blanca; nada del usuario concatenado.
4. **Todo cambio de datos pasa por `Writer`** (tipos → guards → SQL → bitácora). Las RPC se saltan permisos, **no** guards.
5. **Los mensajes de negocio son estables**: el front los muestra y las pruebas los verifican. Cambiarlos es cambiar el contrato.
6. **El contrato `/api` es estable**: rutas, métodos, formas de error `{message, code, details, hint}`, claves exactas de las RPC (mezcla de camelCase y snake_case **a propósito**), códigos HTTP, cabeceras (`Content-Range`, `Retry-After`). Cambiarlo rompe al front; si lo necesita, hágalo aditivo (campos nuevos) y coordine el front.
7. **La autorización es de Finanzas, con tope**: basta un aprobador cuyo tope cubra el monto; Dirección solo recibe aviso; `admin` no aprueba; quien cotiza no aprueba; las ligas son de un solo uso. No cambie estas reglas sin decisión de Finanzas/Dirección por escrito.
8. **Sin sesión, solo RPC públicas acotadas** (y la lectura de `inv_ubicaciones`/`inv_familias` y el alta de `inv_solicitudes`). Toda RPC pública nueva necesita límite de tasa razonable y no devolver datos sensibles.
9. **Los secretos no van al repositorio, al paquete ni a los logs** (`.env`, `DGA_JWT_SECRET`, contraseñas, semillas con correos reales).
10. **Los ganchos de prueba** (`DGA_TEST_PERMITIR_RELOJ`, `DGA_RPC_EJEMPLOS`, `DGA_BOOTSTRAP_EXTRA`) **apagados** fuera de pruebas.
11. **La aplicación es la barrera principal**; los triggers son opcionales: ninguna regla puede existir *solo* como trigger.
12. **Hora en UTC** en la base y la API; formato de hora local solo al mostrar.

### Lista antes de entregar un cambio
- [ ] ¿Migración nueva (no edité una vieja)? ¿Corrí `dga:generar-instalador`?
- [ ] ¿La tabla/columna nueva está en `config/dga_politicas.php` (si debe exponerse) y protegida (guard/trigger) si es evidencia?
- [ ] ¿Los mensajes siguen en español y no cambié textos de los que dependen el front o las pruebas?
- [ ] ¿Actualicé el front y sus «reglas espejo» si cambió una regla de Compras?
- [ ] ¿Prueba nueva o ajustada, y `node tests/run-all.mjs <filtro>` en verde (y las pruebas vecinas)?
- [ ] ¿`php artisan dga:diagnostico` sin `[FALLO]`? ¿Documentación actualizada (`ARQUITECTURA.md`, `SEGURIDAD.md` si cambia un control)?
- [ ] ¿Respaldo de la base antes de aplicar en producción y `migrate --pretend` revisado?

## 7. Si prefieren Eloquent / modelos

**Hoy el proyecto no usa Eloquent ni modelos.** El motor (`app/Dga`) es **genérico**: lee el esquema de la base (`information_schema`), expone las tablas por REST con permisos declarativos y escribe siempre por `Writer`, que es donde se aplican
guards, tipos y bitácora. No hay una clase por tabla, ni `app/Models`, ni relaciones, ni *observers*. Se eligió así para que el front (que habla estilo PostgREST) y las reglas conservadas del backend original no cambiaran, y porque **todas** las
escrituras debían pasar por un único camino que garantice «nada se borra» y la bitácora.

Qué significa en la práctica:
- **No mezcle** Eloquent con las tablas del motor para **escribir**: un `Equipo::create()` o `$equipo->save()` **se salta** los guards, los permisos, la bitácora y la transacción por petición; sería una puerta trasera a «nada se borra». Un `delete()` de Eloquent lo permitiría.
- **Sí puede** agregar modelos Eloquent para **sus propios módulos nuevos** (tablas que el motor genérico no maneja), sin tocar el motor:
  1. Migración y tabla normales (§3.2) o con el *Schema Builder* de Laravel (en ese caso borre la caché del esquema, §3.1) y **no** declare la tabla en `config/dga_politicas.php` si no quiere exponerla por `/api/rest`.
  2. `php artisan make:model Visita` en `app/Models/` (el autoload `App\` ya existe en `composer.json`), con `$table`, `$fillable`, `$casts` y relaciones.
  3. Controladores y rutas propias, **fuera** del grupo del motor: p. ej. `routes/api.php` → `Route::middleware(AutenticarDga::class)->group(...)` para reutilizar la autenticación JWT y el contexto del usuario (`$request->attributes->get('dga.ctx')`: rol, actor, participante). **Mantenga el prefijo `/api`** y el formato de error (las excepciones ya pasan por `ErroresApi`).
  4. Quien use Eloquent en ese módulo debe **respetar las reglas de oro**: sin `delete()`/`forceDelete()` ni *soft deletes* que oculten datos reales (use un campo `activo`), sin `truncate`, `$timestamps` en UTC (la zona de la app ya es UTC) y registrar los cambios relevantes en la bitácora con `Audit::escribir($ctx, 'tabla', $id, 'ACCION', $antes, $despues)`.
  5. Para lecturas de tablas del motor desde un módulo propio, es más seguro un modelo **de solo lectura** (sin `$fillable`, `public $timestamps = false`, y `save()/delete()` lanzando excepción) o consultas por `$ctx->db`.
- **Conviven dos caminos de conexión**: Eloquent usa la conexión `mysql` de Laravel; `Dga\Db` reutiliza **el mismo PDO**, de modo que una transacción de Eloquent (`DB::transaction`) y una de `Db::tx` comparten la conexión pero llevan **contadores distintos**: no las anide entre sí.
  Tampoco se ejecutan los guards desde Eloquent.
- Si quieren **convertir el motor** en modelos (reescribir `Rest`, `Writer`, `Guards` sobre Eloquent) sería un proyecto aparte: perderían la generalidad (un modelo por tabla y por política), tendrían que reimplementar el contrato PostgREST que usa el front y volver a validar las reglas y 100 % de las pruebas. **No lo recomendamos** salvo un acuerdo explícito con Dirección y el front.
- Un punto intermedio razonable: *Form Requests* o `Validator` de Laravel para entradas de **módulos nuevos**, manteniendo `ApiError::regla` y `ErroresApi` para que los errores sigan teniendo la misma forma (`ErroresApi` ya traduce `ValidationException` a un 400 con el primer mensaje).
