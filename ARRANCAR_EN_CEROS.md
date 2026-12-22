# Arrancar la app en ceros para la carga real (Desarrollo TI)

No se borra nada: se crea **una base nueva y vacía** y la app se apunta a ella. La base actual (con las pruebas y su bitácora) queda intacta;
para volver basta regresar `DB_DATABASE` al nombre anterior.

**La base nueva trae:** los 29 sitios iniciales, las familias y el catálogo. **No trae:** inventario, personas del Directorio, cuentas,
auditorías, solicitudes ni bitácora. Las personas y el inventario se suben desde la pantalla.

Rama `DO` de `gvdes/vault` y `gvdes/vaultapp`. Si aún no se aplicó `ACTUALIZAR_TIPO_Y_SUCURSALES.md`, con estos pasos queda aplicado.

## 1. Código y respaldo

```bash
git fetch origin && git checkout DO && git pull
mysqldump --single-transaction -u USUARIO -p BASE_ACTUAL > respaldo_antes_de_cero.sql
```

## 2. Base nueva

Crear una base **vacía** (`utf8mb4` / `utf8mb4_unicode_ci`) con su usuario, poner su nombre en `.env` (`DB_DATABASE`, y `DB_USERNAME` / `DB_PASSWORD` si cambian) y:

```bash
php artisan config:clear && php artisan cache:clear
php artisan migrate --force
```

Comprobar que `.env` sigue con `DGA_MODULO_COMPRAS=false`.

## 3. Cuentas (las anteriores no se copian)

Una por persona. `--generar` muestra la contraseña temporal una sola vez; se entrega en persona.

```bash
php artisan dga:usuario crear USUARIO_DIRECCION --nombre="Nombre Apellido" --rol=admin --generar
php artisan dga:usuario crear USUARIO_SOPORTE --nombre="Nombre Apellido" --rol=capturista --generar
php artisan dga:usuario crear USUARIO_MTTO --nombre="Nombre Apellido" --rol=mantenimiento --generar
php artisan dga:usuario crear USUARIO_TALENTO --nombre="Nombre Apellido" --rol=talento --generar
```

## 4. Dominios de correo permitidos (se copian de la base anterior)

```sql
UPDATE BASE_NUEVA.cmp_config n JOIN BASE_ACTUAL.cmp_config o ON o.clave = n.clave
   SET n.valor = o.valor WHERE n.clave = 'correo_dominios_permitidos';
```

Si en la pantalla se cambiaron *Reglas de inventario* (días de alerta, texto de la responsiva), capturarlas de nuevo.

## 5. Pantalla y revisión

```bash
php artisan dga:diagnostico
# en vaultapp, rama DO:
npm ci && npx quasar build -m pwa        # con la misma VITE_API_URL que ya usan
```

Los usuarios cierran sesión y vuelven a entrar.

## Orden de carga (lo hace el negocio, en la pantalla)

1. **Ubicaciones:** dar de alta las sucursales que falten y dar de baja las que ya no existan.
2. **Directorio → Importar CSV:** personas (columnas obligatorias `nombre` y `correo`); asignar su rol de proceso a Soporte y a Mantenimiento.
3. **Cargar inventario (Excel/CSV)** en Sistemas y en Mantenimiento, cada uno con su cuenta.
