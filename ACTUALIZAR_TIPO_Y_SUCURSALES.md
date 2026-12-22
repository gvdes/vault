# Actualización: «Tipo» de artículo (Mantenimiento) y sucursales con punto en el mapa (Desarrollo TI)

Rama `DO` de `gvdes/vault` y `gvdes/vaultapp`. Agrega **una migración** (m106: columna `tipo_articulo` en `inv_equipos` e `inv_materiales`). No borra ni cambia datos.
**Primero el backend y después la pantalla:** la pantalla nueva guarda la columna y con la base sin migrar el alta fallaría.

## 1. Backend (carpeta de Laravel)

```bash
mysqldump --single-transaction -u USUARIO -p NOMBRE_DE_LA_BASE > respaldo_antes_m106.sql
git fetch origin && git checkout DO && git pull
php artisan migrate:status        # «Pending»: m106_inv_tipo_articulo
php artisan migrate --force
php artisan config:clear && php artisan cache:clear
```

## 2. Pantalla

```bash
git fetch origin && git checkout DO && git pull
npm ci
npx quasar build -m pwa           # con la misma VITE_API_URL que ya usan
```

## 3. Comprobar (sin crear registros)

- Mantenimiento → Herramienta: hay columna **Tipo** y botones por tipo.
- Ubicaciones: el botón dice **«+ Nueva sucursal o sitio»** y el formulario muestra el mapa.

Las sucursales nuevas, sus puntos y sus bajas los administran Dirección, Soporte y Mantenimiento desde la pantalla. El mapa usa OpenStreetMap (igual que Inicio).
