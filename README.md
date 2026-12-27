# Liga de Bádminton de los Viernes UNI

Aplicación web para organizar la liga de bádminton del club: permite consultar partidos y rankings, y administrar jornadas, participantes, competiciones y resultados.

## Funcionalidades

- Partidos: consulta de encuentros, fases de grupos y cuadros eliminatorios.
- Rankings individuales de categorías masculinas, femeninas y dobles, con puntos por jornada y mejores resultados de temporada.
- Gestor de competición para crear jornadas, inscribir participantes, generar partidos y registrar resultados.
- Opción de parejas rotativas en jornadas de dobles: inscripción individual, seis rondas clasificatorias y final formada por la clasificación individual.
- Sincronización de los datos con Google Sheets mediante Google Apps Script.

## Desarrollo

Requiere Node.js `>=22.12.0`.

```sh
npm install
npm run dev
```

## Compilar y previsualizar

```sh
npm run build
npm run preview
```

La aplicación usa Astro y guarda una copia local en el navegador. La conexión con Google Sheets y la autenticación administrativa pasan por una función de Vercel; `astro dev` por sí solo sirve la interfaz, pero no ejecuta esa función.

## Configuración de seguridad y despliegue

Antes de publicar esta versión, prepara y prueba el nuevo backend en un entorno de prueba. No compartas los secretos en el repositorio ni en capturas o mensajes.

1. Genera un secreto aleatorio de al menos 32 caracteres y un PIN administrativo de al menos 6 caracteres. En cada proyecto Apps Script, configura en **Configuración del proyecto → Propiedades del script** las propiedades `SERVICE_SECRET` y `ADMIN_PIN`. Utiliza el mismo secreto de servicio en las hojas autorizadas.
2. Despliega el código actualizado de Apps Script como aplicación web. En Vercel, configura las variables de entorno `APPS_SCRIPT_SERVICE_SECRET` con el mismo secreto y `APPS_SCRIPT_URLS` con las URL autorizadas, separadas por comas. Las URL deben ser implementaciones HTTPS de `script.google.com`.
3. Despliega la aplicación y comprueba en un entorno de prueba el acceso, la lectura pública, la escritura, la sincronización y la restauración de una copia. Para probar también la función de Vercel localmente se necesita Vercel CLI y su configuración de entorno; `npm run dev` no proporciona `/api`.
4. Al migrar producción, archiva o deshabilita **todas las implementaciones anteriores** de Apps Script que sigan accesibles y revisa los permisos de las hojas. El nuevo código no puede proteger una implementación antigua que continúe publicada.

La sesión usa una cookie HttpOnly, SameSite y, en HTTPS, Secure; caduca a las ocho horas y se revoca al cerrar sesión. Cinco intentos de PIN fallidos bloquean temporalmente los accesos durante 15 minutos para todos los administradores de esa hoja. El registro del script incluye operaciones y revisiones, sin PIN ni datos completos. Como el PIN es compartido, no permite atribuir los cambios a una persona concreta.

La lectura pública incluye únicamente los socios que aparecen en inscripciones o partidos, con los datos necesarios para los rankings y las parejas rotativas. El directorio completo solo se entrega con sesión administrativa. Las copias locales pendientes pueden contener datos administrativos y deben protegerse en dispositivos compartidos.

## Pruebas y Apps Script

```sh
npm test
npm run sync:apps-script
```

`src/lib/appsScriptBackendCode.js` es la fuente mantenida del backend Apps Script que se copia desde la interfaz. `Molaye/gs_liga_viernes.gs` es la copia de despliegue para otra hoja: el comando `sync:apps-script` actualiza su lógica desde la fuente y conserva el `SHEET_ID` propio de esa copia. Después de cambiar el backend, despliega nuevamente el Apps Script correspondiente.

El backend devuelve una revisión de los datos y exige esa revisión en las operaciones de escritura. Por ello, sincronizar requiere una conexión al backend actualizado y haber cargado primero los datos remotos. Si la revisión cambió, la aplicación rechaza la escritura para evitar sobrescribir cambios concurrentes; hay que recargar y revisar antes de volver a intentarlo. La sincronización completa valida el contenido y trata de restaurar las filas previas si falla una escritura.

Evita editar directamente Google Sheets mientras la aplicación está escribiendo: el bloqueo del script no impide modificaciones manuales simultáneas y no hay una transacción que las incluya. Antes de restaurar o hacer cambios importantes, descarga una copia de seguridad; si aparece un conflicto, revisa las dos versiones antes de elegir cuál conservar.

Antes de migrar, comprueba también una copia de los datos históricos. Se conservan partidos antiguos sin competición o sin lista de inscritos; si existe una lista, los participantes deben figurar en ella. La sincronización y la restauración rechazan partidos sin jornada y resultados incompatibles con su formato. Esos datos pueden seguir consultándose, pero habrá que corregirlos antes de sincronizar o restaurar la copia. Guarda una copia externa antes de hacer cualquier corrección.

Las jornadas y partidos siguen siendo públicos a través de la función de Vercel, pero Apps Script exige el secreto de servicio incluso para las lecturas. Las escrituras requieren además una sesión administrativa válida. Cambiar el dominio no comparte el almacenamiento local del navegador entre los dos dominios; para cambiar de hoja primero hay que resolver los cambios locales pendientes y volver a iniciar sesión.

Los desempates de grupos vigentes son, en este orden: victorias, diferencia de sets, diferencia de puntos y nombre. Las clasificaciones se muestran como provisionales mientras haya partidos de grupo pendientes.

Si un empate coincide con el corte para clasificarse, el gestor permite elegir quién avanza; inicialmente se propone el orden automático. Regenerar el cuadro sustituye los partidos anteriores y sus resultados después de pedir confirmación. Al modificar una clasificación que ya tiene fases posteriores se advierte que estas se eliminarán; en parejas rotativas también se invalida la final si cambia un resultado clasificatorio.

Una jornada puede marcarse definitiva incluso con partidos pendientes, tras una advertencia, y puede reabrirse desde el gestor. El estado definitivo no bloquea todas las operaciones. Las eliminatorias admiten rondas de más de 32 participantes.

En parejas rotativas, los desempates individuales son: victorias, diferencia de puntos, puntos a favor y nombre. La hoja `Jornadas` añade `ParejasRotativas` después de sus encabezados existentes. El Apps Script reconoce tanto los encabezados estándar como los nombres heredados `ID_Jornada` y `BO3_Desde`, y conserva columnas adicionales como `Creada`. Las hojas `Partidos` e `Inscritos` mantienen sus formatos actuales.

## Puntos de ranking

En todas las modalidades y formatos se asignan por posición: 100 al primero, 85 al segundo, 75 al tercero y cuarto, 65 del quinto al octavo, 55 del noveno al decimoctavo y 45 desde el decimonoveno. Las parejas fijas comparten puntuación. En la final de parejas rotativas, ambos ganadores reciben 100 y ambos perdedores 85; los demás se clasifican a partir del quinto puesto. Cuando no hay semifinales, el tercero y cuarto se determinan mediante la clasificación existente.

Antes de terminar la competición se asignan puntos provisionales según la posición actual. Los jugadores con partidos pendientes y quienes deben avanzar a una ronda aún no generada aparecen como «Pendiente», sin sumar esa jornada hasta resolverla; los demás puntos pueden cambiar al actualizarse la clasificación. No se utilizan los puntos precalculados de dobles mixtos conservados en la hoja: las jornadas históricas se recalculan a partir de sus inscripciones y partidos, y sin esos datos no pueden puntuarse. El total de cada categoría suma únicamente las tres mejores jornadas puntuadas de cada jugador.
