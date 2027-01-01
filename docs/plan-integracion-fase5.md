# Plan de integración y reversión — Fase 5

## Resumen

PR `phase5-close` → `main`. Rama preservada desde `2bf0c9c`; no se ha desplegado. El workflow debe completar `test` antes de considerar `deploy`.

## Alcance del PR

Integra la rama `phase5-close` sobre `main` para cerrar el ciclo de convocatoria, acta, lectura, corrección y preparación automática. El workflow tiene `deploy.needs: test`: en `phase5-close` se ejecutan pruebas, pero el job de producción queda omitido; al integrar a `main`, solo se despliega si el job de pruebas pasa.

## Migraciones incluidas

El `schema.sql` aplica migraciones aditivas e idempotentes:

- `school_calendar_periods` e índice por curso/fechas.
- `departments.agenda_cutoff_days`.
- `school_settings.minute_send_due_lective_days`.
- `meetings.secretary_id` y `meetings.secretary_can_send`.
- `minutes.draft_revision`.
- `minute_attendance` por acta y versión.
- `agenda_items.note` y `agenda_items.document_url`.
- `minute_submission_reminder_log` y `meeting_reminder_log`.
- `minute_agreements.updated_at`, `minute_agreements.lineage_id`, trigger de continuidad y `minute_agreement_events`.

El backfill `lineage_id=id` conserva la relación de acuerdos ya existentes. No se eliminan ni renombran columnas/tablas. **No hay migraciones down**; las adiciones se dejan al revertir código.

## Copia de seguridad previa

Antes de integrar/desplegar se tomó un dump PostgreSQL custom format en:

`/opt/backups/reuniones/pre-phase5-2027-01-01.dump`

- Tamaño: 72 554 bytes.
- SHA-256: `c4570f52827180fb23dcb1259bc65a95b46e6a9152f098b3e9e5a91a17d3693a`.
- Permisos: `0600`, bajo directorio `0700`.

## Vuelta atrás

1. Si la ejecución falla antes de actualizar contenedores, detener el flujo; no ejecutar comandos de despliegue alternativos.
2. Si el código desplegado presenta un problema, revertir el merge commit en `main`. El revert vuelve a pasar por el workflow; las columnas/tablas aditivas permanecen y el código anterior las ignora.
3. El rollback de código conserva reuniones, actas, lecturas, notas y acuerdos creados después del despliegue. No se restaura la base completa para una reversión de código.
4. Solo si hay corrupción de datos y se aprueba una restauración: tomar primero un segundo dump post-despliegue, restaurar el dump previo en una base de staging, identificar y reconciliar los registros creados entre ambos respaldos y planificar expresamente su recuperación. No restaurar a ciegas sobre producción.

## Preflight de producción

Preflight leído antes del PR:

- Los secretos SMTP existen en GitHub y el transport configurado en el contenedor actual supera `nodemailer.verify()`.
- El contenedor actualmente desplegado no tiene `APP_ENV` ni `NODE_ENV`; no se ha modificado. El workflow de esta rama los escribe como `production` en `.env` justo antes de `docker compose up` y aborta si el contenedor no los cumple.
- La imagen candidata contiene Chromium (`/usr/bin/chromium`, versión 158); el deploy job verifica el binario.
- En el contenedor actual `/__test/impersonate` devolvió 404 con encabezado secreto. En la candidata, la suplantación además exige `NODE_ENV=test`, origen loopback HTTP y base `reuniones_test`.

Tras integrar, el workflow verifica otra vez esos valores y hace el POST de comprobación de suplantación con un secreto ficticio; la respuesta requerida es 404. La comprobación no llama a la URL pública ni toca datos de usuarios.
