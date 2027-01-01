# Comprobación manual de Fase 5

## Cuentas reales necesarias

Las identidades `prueba.*@alcaste-lasfuentes.com` de la semilla solo existen en la base aislada y no inician sesión con Google. Para la pasada manual hacen falta cuatro cuentas Google reales del dominio:

1. **Dirección:** usuario con rol de Dirección.
2. **Responsable:** responsable del equipo semanal y miembro de la Comisión de Convivencia.
3. **Miembro/secretario/a:** miembro del semanal, sin pertenencia a Convivencia; asignarlo como secretario/a de una reunión cuando la interfaz lo permita.
4. **Personal ajeno:** usuario sin pertenencia a ninguno de los dos equipos.

Si ya existen, basta con indicar sus correos y confirmar la pertenencia a los dos equipos. Si no existen, hay que crearlos en Google y luego añadirlos a la app con esos roles. La suplantación automatizada no reemplaza esta revisión humana.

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

En una instancia local separada `http://127.0.0.1:8089`, el script deja los IDs estables para inspección técnica. No se debe ejecutar la semilla contra producción. La reunión enviada de prueba tiene la nota privada vinculada a su reunión y acta; el test del renderizador comprueba que el asunto privado no entra en el HTML imprimible.
