<?php

use Illuminate\Support\Facades\Schedule;

/*
 * Tareas programadas. En Hostinger basta UN cron (hPanel -> Cron Jobs, cada minuto):
 *     php /home/USUARIO/dga-backend/artisan schedule:run >> /dev/null 2>&1
 * y aquí se declara qué corre y cuándo (php artisan schedule:list las muestra).
 */

// Intentos de borrado/modificación detectados por los triggers de la base: pasan a la bitácora y se avisa a Dirección.
Schedule::command('dga:intentos-borrado')->everyFiveMinutes()->withoutOverlapping(10);

// Envío de correos (cola cmp_notificaciones -> correo de Laravel/SMTP) cada minuto. --con-intentos-borrado además pasa a la bitácora los
// intentos de borrado detectados por los triggers y deja la alerta a Dirección en la misma corrida (la tarea de arriba queda como respaldo).
// withoutOverlapping evita dos corridas a la vez (el emisor además toma un GET_LOCK de MySQL y reclama cada correo de forma atómica).
Schedule::command('dga:enviar-correos --con-intentos-borrado')->everyMinute()->withoutOverlapping(10);
