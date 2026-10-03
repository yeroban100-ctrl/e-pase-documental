# Icono de automatización de procesos

| Archivo | Descripción |
| --- | --- |
| `automatizacion.png` | PNG original recibido. |
| `icono-simple.png` | Nuevo icono PNG integrado en la plantilla. |
| `icono-simple-blanco.png` | Versión blanca con transparencia conservada. |
| `icono-base-blanco.png` | Conversión exacta a blanco del PNG proporcionado, con transparencia conservada. |
| `vista-previa-icono-blanco.png` | Vista de comprobación sobre fondo turquesa. |
| `automatizacion-de-procesos-hud.svg` | Versión final vectorial, con ventana de navegador, flujo y engranaje dentro de una interfaz circular tecnológica. |
| `vista-previa-automatizacion-hud.png` | Render de comprobación del SVG sobre fondo oscuro. |
| `automatizacion-de-procesos-hud-limpio.svg` | Variante vectorial depurada con la nueva plantilla de anillos y el icono de automatización reducido al núcleo. |
| `vista-previa-automatizacion-hud-limpio.png` | Render de la variante vectorial depurada. |
| `plantilla-hud-icono.svg` | Plantilla autónoma con capas nombradas y un espacio reemplazable para cualquier PNG. |
| `capas hud/` | Componentes SVG separados: exterior, escalas radiales, anillo segmentado y núcleo interior. |
| `vista-previa-plantilla-hud.png` | Comprobación visual de la plantilla ensamblada con un icono de ejemplo. |
| `vista-previa-hud-limpio.png` | Comprobación de la iteración limpia: escalas más ligeras, segmentos más selectivos y núcleo con mayor respiración. |
| `vista-previa-icono-simple-final.png` | Vista final del nuevo icono dentro de la composición HUD. |
| `vista-previa-capas-hud.png` | Comparación de las cuatro capas vectoriales por separado. |
| `vista-previa-anillo-exterior.png` | Comprobación aislada del anillo perimetral limpio. |

El SVG vectorial `automatizacion-de-procesos-hud.svg` tiene fondo transparente, lienzo `512 × 512` y no incorpora imágenes rasterizadas. La plantilla `plantilla-hud-icono.svg` enlaza deliberadamente el PNG de la capa superior para poder reemplazarlo.

La iteración limpia mantiene la paleta turquesa/verde (`#73ddd0`, `#5bcbbb`, `#42b4a7`) y aplica una jerarquía más clara: el anillo exterior queda abierto, las escalas pasan a 48 marcas principales y 24 marcas secundarias, el anillo segmentado usa separadores espaciados y el núcleo reduce el peso de sus bordes.
