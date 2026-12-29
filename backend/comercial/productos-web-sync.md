# Sincronización de productos web → conoflex-app

Guía para el **equipo web**. Objetivo: que cada cambio en la tabla `productos` del sitio
(base `conoflex_ar_2`) se refleje en conoflex-app, para que la IA que redacta los borradores
de mail use siempre datos correctos y actualizados.

El sitio **empuja** los cambios a un endpoint de conoflex-app (no hay conexión a su base ni
consultas repetidas: solo una llamada HTTP cuando un producto cambia). conoflex-app guarda una
copia propia en su tabla `productos_web`.

## Autenticación

Todas las llamadas llevan un header con un token secreto, acordado entre los dos equipos:

```
X-Sync-Token: <TOKEN_SECRETO>
Content-Type: application/json
```

El mismo token se configura en el backend de conoflex-app en la variable de entorno
`PRODUCTOS_SYNC_TOKEN` (mínimo 16 caracteres). Sin token válido, la llamada devuelve 401.

## Base URL

```
https://conoflex-app.vercel.app
```

Entonces las dos rutas quedan:

- `https://conoflex-app.vercel.app/api/productos-web/sync`
- `https://conoflex-app.vercel.app/api/productos-web/sync-completo`

(Alternativa directa al backend, por si el proxy diera problemas: `http://66.97.34.163:3001/api/productos-web/sync`. Preferir siempre la de Vercel, que va por HTTPS.)

## 1) Cambio puntual — al crear, editar o dar de baja un producto

Llamar **una vez por cada guardado**, con el producto que cambió:

```
POST /api/productos-web/sync
```

Cuerpo: el producto (o varios en `productos: [...]`).

```json
{
  "prod_id": 2,
  "prod_cod": "1570L-2R",
  "prod_modelo": "King Cone Light PVC Flexible con memoria",
  "prod_precio": 15.5239,
  "prod_desc": "<p>Cono de señalización vial de 70 cm…</p>",
  "usos_recomendados": "<ul><li>Exposición de motos…</li></ul>",
  "prompt_ia": "Cono liviano para señalización temporal.",
  "activo": 1
}
```

**Baja / discontinuado:** mandar el mismo producto con `"activo": 0`. No hace falta borrar nada;
conoflex-app lo marca como inactivo y la IA deja de ofrecerlo.

Respuesta: `{ "ok": true, "recibidos": 1 }`

## 2) Lista completa — una vez al día (red de seguridad)

Por si alguna llamada puntual se perdiera (p. ej. el backend estaba caído), mandar **una vez al
día** la lista completa de productos activos en una sola llamada:

```
POST /api/productos-web/sync-completo
```

```json
{ "productos": [ { "prod_id": 1, "prod_cod": "...", ... }, { "prod_id": 2, ... } ] }
```

conoflex-app guarda todos los recibidos y **da de baja (inactiva) los que no estén en la lista**,
así nunca queda desincronizado. Respuesta: `{ "ok": true, "recibidos": N, "desactivados": M }`.

## Campos

| Campo               | Obligatorio | Nota                                                        |
|---------------------|-------------|-------------------------------------------------------------|
| `prod_id`           | **Sí**      | ID del producto en la base web. Es la clave para actualizar.|
| `prod_cod`          | Sí          | Código (ej. `1570L-2R`).                                    |
| `prod_modelo`       | Sí          | Nombre del modelo.                                          |
| `prod_precio`       | No          | Número. Si no hay, mandar `null`.                           |
| `prod_desc`         | No          | Descripción. Puede ir **tal cual, con HTML**: se limpia acá.|
| `usos_recomendados` | No          | Usos. También puede ir con HTML.                            |
| `prompt_ia`         | No          | Texto para orientar a la IA.                                |
| `activo`            | No          | `1` activo (por defecto) / `0` baja.                        |
| `moneda`            | No          | Ej. `"USD"`. Por defecto `USD`.                             |

No hace falta limpiar el HTML ni las entidades (`&ntilde;`, `&oacute;`, etc.): conoflex-app lo
convierte a texto plano. Alcanza con mandar estos campos (no las 60 columnas de la tabla).

## Ejemplo con curl

```bash
curl -X POST "https://conoflex-app.vercel.app/api/productos-web/sync" \
  -H "X-Sync-Token: <TOKEN_SECRETO>" \
  -H "Content-Type: application/json" \
  --data '{"prod_id":2,"prod_cod":"1570L-2R","prod_modelo":"King Cone Light","prod_precio":15.52,"prod_desc":"<p>Cono…</p>","activo":1}'
```

## Recomendación de implementación

En el flujo de guardado de un producto (y en el de baja), agregar un "gancho" que arme este JSON
y haga el POST. Si el POST falla, reintentar un par de veces; la lista completa diaria cubre
cualquier aviso perdido.
