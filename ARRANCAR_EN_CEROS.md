# Arrancar el inventario en ceros, conservando el directorio (Desarrollo TI)

Lo cargado hasta hoy en los inventarios es de ejemplo. No se borra nada: se crea **una base nueva**, se le copia el directorio y la app se apunta a ella.
La base actual queda intacta; para volver basta regresar `DB_DATABASE` al nombre anterior.

| Se conserva (se copia) | Queda en ceros |
|---|---|
| Personas del Directorio (activas y dadas de baja) | Equipos, herramienta, materiales y sus movimientos |
| Cuentas y contraseñas | Auditorías, responsivas, cargos por pérdida, mantenimientos |
| Sucursales y ubicaciones (con árbol, puntos y bajas), familias | Solicitudes, proveedores y bitácora |
| Ajustes (dominios de correo, reglas de inventario) | |

Rama `DO` de `gvdes/vault` y `gvdes/vaultapp`. Si aún no se aplicó `ACTUALIZAR_TIPO_Y_SUCURSALES.md`, con estos pasos queda aplicado.
Hacerlo cuando nadie esté capturando.

## 1. Código y respaldo

```bash
git fetch origin && git checkout DO && git pull
mysqldump --single-transaction -u USUARIO -p BASE_ACTUAL > respaldo_antes_de_cero.sql
```

## 2. Base nueva

Crear una base **vacía** (`utf8mb4` / `utf8mb4_unicode_ci`) en el mismo servidor, con un usuario que además pueda **leer** la base actual
(`GRANT SELECT ON BASE_ACTUAL.*`). Poner la nueva en `.env` (`DB_DATABASE`, y `DB_USERNAME` / `DB_PASSWORD` si cambian) y:

```bash
php artisan config:clear && php artisan cache:clear
php artisan migrate --force
php artisan dga:copiar-directorio BASE_ACTUAL     # antes de crear ninguna cuenta: solo llena una base recién migrada
```

El comando muestra cuántas personas, cuentas y ubicaciones copió. `BASE_ACTUAL` solo se lee. Comprobar que `.env` sigue con `DGA_MODULO_COMPRAS=false`.

## 3. Pantalla y revisión

```bash
php artisan dga:diagnostico
# en vaultapp, rama DO:
npm ci && npx quasar build -m pwa        # con la misma VITE_API_URL que ya usan
```

Los usuarios cierran sesión y vuelven a entrar (mismas contraseñas). En la pantalla: Directorio y Ubicaciones con los datos de siempre; los dos inventarios vacíos.

## Carga real (la hace el negocio, en la pantalla)

1. **Ubicaciones:** dar de alta las sucursales que falten y dar de baja las que ya no existan.
2. **Cargar inventario (Excel/CSV)** en Sistemas y en Mantenimiento, cada uno con su cuenta.
