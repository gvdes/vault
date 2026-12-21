# Roles de Soporte y de Mantenimiento en la plataforma (Fase 1 «solo inventario»)

Define qué ve y qué puede hacer cada custodio del inventario, para que Desarrollo TI cree las cuentas con el rol correcto.
Está escrito **por puesto y por rol, sin nombres de personas** (el repositorio es público): los nombres, apellidos y correos se pasan a Hugo por canal privado.
Las cuentas se crean en el servidor; la contraseña sale una sola vez y se entrega en persona (nunca por correo ni chat).

| Puesto | Rol en la plataforma | Dominio que opera | Usuario sugerido |
|---|---|---|---|
| Gerente de Infraestructura y Soporte de Redes (Soporte / TI) | `capturista` | Inventario de **Sistemas** | `soporte.ti` (Desarrollo puede cambiarlo) |
| Gerente de Mantenimiento | `mantenimiento` | Inventario de **Mantenimiento** | `mantenimiento.gerencia` (Desarrollo puede cambiarlo) |

---

## 1. Soporte / TI — rol `capturista`

**Qué ve:** Inventario de Sistemas con costos; Solicitudes; Auditorías; Ubicaciones; Mapa; Directorio; Responsivas; Cargos por pérdida; Bajas con adeudo. Mantenimiento solo en consulta.

**Qué puede hacer**
1. Dar de alta todo lo que entra a Sistemas (equipos y refacciones), de forma manual o con **Cargar inventario (Excel/CSV)** para el inventario que ya existe.
2. Asignar equipos a personas del Directorio y generar la responsiva (con la cláusula de devolución).
3. Llevar el árbol de **Ubicaciones**: sucursal › piso › bodega › anaquel (crear, mover, dar de baja con motivo).
4. Resolver solicitudes y correr auditorías del inventario de Sistemas.
5. **Baja de personal:** marcar cada equipo como DEVUELTO o NO DEVUELTO. El no devuelto genera un cargo con el valor calculado (con depreciación).
6. Administrar el Directorio: alta de personas, cambio de sucursal, desactivar y reactivar (no puede dar roles de dirección ni de finanzas).

**Qué no puede hacer**
1. Operar el inventario de Mantenimiento (solo lo ve).
2. Cambiar, después del alta, los datos de compra (serie, proveedor, factura, costo): lo corrige Dirección.
3. Editar reglas, la cláusula de la responsiva ni reabrir un cobro.
4. Borrar nada. Si lo intenta, queda en bitácora y se avisa a Dirección.
5. Crear proveedores del catálogo (el servidor se lo rechaza): en su carga de Excel el proveedor queda como texto.

**Crear la cuenta**
```bash
php artisan dga:usuario crear soporte.ti --nombre="Nombre Apellido" --rol=capturista --generar
php artisan dga:usuario ligar-participante soporte.ti ID_DEL_PARTICIPANTE
```

---

## 2. Mantenimiento — rol `mantenimiento`

**Qué ve:** Inventario de Mantenimiento con costos (material, herramienta, equipo de valor); Solicitudes; Auditorías; Ubicaciones; Mapa; Directorio; Responsivas; Cargos por pérdida; Bajas con adeudo. Sistemas solo en consulta.

**Qué puede hacer**
1. Dar de alta todo lo que entra a Mantenimiento: material, herramienta y equipo de valor; entradas, salidas y traslados a sucursal; o cargar lo existente con **Cargar inventario (Excel/CSV)**.
2. Asignar herramienta y equipo a personas del Directorio y generar la responsiva.
3. Llevar el árbol de **Ubicaciones**: dónde está cada artículo.
4. Resolver solicitudes, correr auditorías y llevar el calendario preventivo.
5. **Baja de personal:** marcar cada artículo como DEVUELTO o NO DEVUELTO (el no devuelto genera cargo con el valor calculado).
6. En el Directorio administra **solo colaboradores** (personas sin rol o con rol solicitante). Si intenta tocar a alguien con otro rol, el sistema lo rechaza con un aviso.
7. Crear proveedores del catálogo de Mantenimiento.

**Qué no puede hacer**
1. Operar el inventario de Sistemas.
2. Editar personas con roles de Finanzas, Tesorería, Dirección, Talento, etc.
3. Cambiar datos de compra ya registrados, editar reglas o la cláusula, ni reabrir un cobro.
4. Borrar nada. Si lo intenta, queda en bitácora y se avisa a Dirección.

**Importante:** cada técnico de Mantenimiento debe tener **su propia cuenta** (una por persona). Todos los que tengan el rol `mantenimiento` tienen los mismos permisos; no existe un rol intermedio.

**Crear la cuenta**
```bash
php artisan dga:usuario crear mantenimiento.gerencia --nombre="Nombre Apellido" --rol=mantenimiento --generar
php artisan dga:usuario ligar-participante mantenimiento.gerencia ID_DEL_PARTICIPANTE
```

---

## 3. Controles que protegen al custodio y a la empresa

- Todo movimiento queda en la bitácora con quién lo hizo. **Nada se borra:** solo se da de baja con motivo.
- No se puede dar de baja a una persona con equipos asignados sin devolución o sin cargo registrado (el servidor lo bloquea incluso para un administrador).

## 4. Baja de personal: quién hace qué

| Paso | Quién | Qué hace |
|---|---|---|
| 1 | Talento, Dirección, Soporte o Mantenimiento | Inicia la baja desde Directorio › Desactivar y escribe el motivo. |
| 2 | Soporte (equipos de Sistemas) y Mantenimiento (herramienta y equipo de Mantenimiento) | Marcan cada artículo como DEVUELTO (se guarda en una ubicación) o NO DEVUELTO (se genera el cargo con el valor calculado). |
| 3 | El sistema | Avisa por correo a Talento y Dirección cuando hay equipo no devuelto (una vez por persona y baja). |
| 4 | Talento y Dirección | Dan seguimiento en «Bajas con adeudo» y marcan el estado de cobro: pendiente, descontado en finiquito, pagado, condonado (con motivo) o recuperado (con motivo). |
| 5 | Talento y Dirección | Imprimen la «Relación de equipos no devueltos y valor calculado» para firmas. |
| 6 | Talento | Confirma la baja. El botón solo se habilita cuando ya no quedan equipos pendientes. |

Notas:
- Soporte y Mantenimiento (cada uno en su área) y Dirección son quienes marcan Devuelto / No devuelto. Talento no lo hace: solo ve y gestiona el cobro.
- El valor calculado lo propone la app (valor depreciado) y nadie lo cambia después; lo que cambia es el estado de cobro.
- El descuento del finiquito y la cláusula de la responsiva son **propuestas**: validarlas con Recursos Humanos y Legal antes de usarlas (LFT art. 110). No es asesoría legal.

Ver también `PASOS_FASE1_PARA_HUGO.md` (instalación y verificación) y, en el paquete completo, `ACCESOS_POR_PERFIL.md` (todos los perfiles).
