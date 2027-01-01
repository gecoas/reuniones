# Comprobación manual de Fase 5

## Preparar la pasada manual local

No se crean cuentas Google. Se usan las cuatro identidades semilla en una base local separada `reuniones_test`; la suplantación solo funciona con `NODE_ENV=test`, URL local HTTP, esa base y un secreto local. El CI también deja el intento de suplantación bloqueado si la URL es la de producción.

1. Inicia PostgreSQL de pruebas y ejecuta `NODE_ENV=test TEST_DATABASE_URL=postgres://reuniones:<clave-local>@127.0.0.1:5432/reuniones_test npm run seed:cycle-tests`.
2. Inicia el servidor con `NODE_ENV=test APP_ENV=test APP_URL=http://127.0.0.1:8089 PORT=8089 DATABASE_URL=<misma-URL> ENABLE_TEST_IMPERSONATION=1 TEST_IMPERSONATION_SECRET=<secreto-local> SESSION_SECRET=<secreto-local> SMTP_HOST=<Mailpit> SMTP_PORT=1025 SMTP_USER=<usuario> SMTP_PASSWORD=<clave> SMTP_FROM=no-reply@reuniones.test npm start`.
3. Abre `http://127.0.0.1:8089` y en la consola del navegador ejecuta, cambiando el correo para cada rol:

   ```js
   await fetch('/__test/impersonate', {
     method: 'POST', credentials: 'same-origin',
     headers: { 'Content-Type': 'application/json', 'X-Test-Impersonation-Secret': '<secreto-local>' },
     body: JSON.stringify({ email: 'prueba.responsable@alcaste-lasfuentes.com' })
   });
   location.reload();
   ```

La respuesta instala una cookie de sesión local `HttpOnly` y registra el uso en `test_impersonation_audit`. Los correos semilla solo se usan en la base local. Para una comprobación breve de producción después del despliegue, basta con las cuatro cuentas reales existentes; no hay que crear cuentas nuevas: Dirección, responsable semanal/miembro mensual, miembro semanal/secretario y personal ajeno a ambos.

## Guion de 12 criterios

Usar los enlaces relativos sobre la instancia de prueba iniciada con esas cuentas.

1. **Serie y festivos:** como responsable, abrir `/equipos/<semanal>/reuniones`, crear serie semanal y confirmar que las fechas de periodos no lectivos configurados se omiten con aviso. Mover y cancelar otra ocurrencia: ambas acciones piden motivo.
2. **Punto y documento:** proponer un punto desde la convocatoria, enlazar el documento previo y abrir el acta: el punto debe aparecer en «Puntos tratados».
3. **Preparación:** con acuerdos pendientes y objetivo en riesgo, abrir la siguiente reunión; comprobar que aparecen al inicio, con responsable/plazo, y que también se informa cuando no hay nada pendiente.
4. **Acta precargada/aplazamientos:** abrir el acta, verificar cabecera y puntos precargados; marcar uno «Aplazado», indicar motivo y confirmar. Crear la siguiente reunión y comprobar que reaparece marcado como aplazado.
5. **Bloqueo de envío:** dejar un acuerdo sin responsable y luego otro sin fecha. En ambos casos pulsar «Enviar»: debe impedirlo y señalar el acuerdo incompleto.
6. **Destinatarios/correo:** completar y enviar un acta de prueba. Antes del envío, revisar la lista exacta de destinatarios. Comprobar el correo recibido: equipo, fecha y enlace, sin contenido del acta.
7. **Lectura:** como miembro, abrir el enlace y confirmar lectura; como responsable, revisar quién leyó y usar «Recordar lectura» a quien falte, sin reenviar.
8. **Solo lectura/PDF/versiones:** tras enviar, intentar editar; debe estar bloqueado. Imprimir/guardar PDF y comprobar cabecera, equipo, fecha y versión, asistencia, puntos, acuerdos y observaciones; confirmar que no aparece transcripción ni nota privada. Crear una corrección con motivo y verificar el historial y la conservación de la versión anterior.
9. **Nota privada:** desde la reunión/acta, usar «Añadir nota privada». Como miembro, comprobar que no hay botón, apartado ni contador. Como responsable y Dirección, abrir la nota y confirmar que no se filtra al acta/PDF.
10. **Acuerdo vencido:** comprobarlo en «Mis acuerdos», pestaña Acuerdos y preparación de la próxima reunión. La parte de cuadro de mando queda pendiente de Fase 6 y no se debe marcar como pasada ahora.
11. **Permisos directos:** como personal ajeno, abrir `/equipos/<semanal>/reuniones?acta=<id>` y el enlace directo al acta; no debe mostrar reunión ni contenido del acta. Como Dirección, abrir las mismas rutas y probar editar/enviar; debe poder leer, pero no escribir.
12. **Móvil/autoguardado:** en móvil real o emulación estrecha, pasar asistencia, capturar un acuerdo y confirmar lectura sin zoom/desplazamiento horizontal. Editar un borrador, esperar el guardado y comprobar la hora de servidor; abrirlo simultáneamente con otra sesión, editar ambos y verificar el aviso de conflicto y la selección por apartado.

## Rutas semilla automatizadas

En una instancia local separada `http://127.0.0.1:8089`, el script imprime los IDs estables para inspección técnica. No se debe ejecutar la semilla contra producción. La reunión enviada de prueba tiene la nota privada vinculada a su reunión y acta; el renderizador del PDF se prueba sobre ese registro y comprueba que el asunto privado no entra en la salida imprimible.
