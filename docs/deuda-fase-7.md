# Deuda aceptada de Fase 7

Este archivo separa requisitos no completados de Fase 5 de las señales que Fase 6 podrá leer. **Ningún punto de esta lista se considera resuelto por el cuadro de mando de Fase 6.** El prototipo local de Dirección no forma parte de `phase5-close`.

## Deuda explícitamente diferida al cierre de Fase 7

- **REU-09:** archivo de cursos y actas antiguas en solo lectura.
- **REU-13:** invitados puntuales y permisos limitados a una reunión; por dependencia, también las partes de **REU-16, REU-27 y REU-39** que requieren convocados/invitados.
- **REU-18:** detección automática de reunión no celebrada, pregunta al responsable el siguiente día lectivo y transición tras tres días lectivos sin respuesta.
- **REU-31:** apartados opcionales del acta configurables por equipo.
- **REU-10:** cadencia personalizada en días lectivos. Las cadencias estándar ya admitidas sí se pueden usar.
- **REU-15:** fusionar/retirar puntos con motivo visible y protección completa de puntos automáticos.
- **REU-26:** colaboradores opcionales en acuerdos.
- **REU-38:** auditoría de borrado de borradores. La confirmación de borrado con nombre existe, pero no se registra el evento de borrado.
- **REU-04 y REU-50:** buscador completo de reuniones/actas/acuerdos, filtros y pulido de uso móvil/accesible más allá del viewport comprobado.
- **Tanda 4 completa, REU-44 a REU-50:** integración final de acuerdos como tareas con punto de origen/decisión; recordatorios de acuerdos (REU-45); «Mis acuerdos» y vista agrupada del responsable; integración completa de ficha/cuadro; lista por reasignar al salir un responsable; migración de actas antiguas; buscador completo. Partes existentes no convierten la tanda en terminada.

## Parciales menores aún pendientes

- **REU-03:** auditar avisos de audiencia en todas las pantallas, estados vacíos, correos y cualquier adjunto añadido después.
- **REU-05:** completar el historial de pertenencia/cambios de miembros manteniendo autoría histórica.
- **REU-08:** registrar autor y fecha de cada transición de estado de reunión, además del motivo.
- **REU-23:** permitir editar la hora de inicio desde el acta sin editar la convocatoria.
- **REU-24:** asistencia presente/justificada/ausente y secretario/a están; falta identificar invitados como tales junto con REU-13.
- **Criterio de aceptación 3:** la preparación trae acuerdos sin cerrar; falta probar la revisión trimestral completa de objetivos y su enlace.
- **REU-36 / indicador:** el plazo y recordatorio de borrador se calculan; la señal de borrador fuera de plazo en Dirección pertenece a Fase 6 y deberá leerse como señal pendiente hasta estar implementada.

## Dependencia de cadencia para Fase 6

**REU-10 personalizada** no bloquea el semáforo para las cadencias estándar (semanal, quincenal, mensual, trimestral). Si un equipo requiere días personalizados, el cuadro no debe fabricar un estado: debe mostrar **«sin cadencia calculable»** hasta implementar la cadencia y su calendario lectivo.
