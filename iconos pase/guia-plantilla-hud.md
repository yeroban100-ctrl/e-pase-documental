# Plantilla HUD modular

La plantilla autónoma `plantilla-hud-icono.svg` contiene cinco grupos editables, en este orden:

1. `01-anillo-exterior.svg`: pestañas, contorno y arco exterior.
2. `02-escalas-radiales.svg`: marcas técnicas exteriores e interiores, ahora con una cadencia 48/24 más ligera para evitar ruido visual.
3. `03-anillo-segmentado.svg`: bandas circulares, segmentos y divisiones cardinales.
4. `04-anillo-interior.svg`: borde interior y núcleo de color.
5. `icono-simple.png`: nuevo icono PNG superior integrado.

## Reemplazar el icono PNG

Abre `plantilla-hud-icono.svg` en un editor de texto o SVG y busca el elemento con `id="icono-png"`. Cambia solamente el valor de `href`:

```xml
<image id="icono-png" href="mi-icono.png" ... />
```

Coloca el PNG nuevo en la misma carpeta que la plantilla. El filtro `png-a-blanco` convierte automáticamente el contenido visible a blanco y conserva el canal transparente. Para mantener los colores originales del PNG, elimina `filter="url(#png-a-blanco)"`.

Las propiedades `x`, `y`, `width` y `height` controlan la posición y el tamaño del icono. Los valores iniciales crean una caja centrada de `172 × 172` dentro del núcleo, dejando un margen similar al de la imagen de referencia.

Los anillos también están disponibles por separado en la carpeta `capas hud`. La plantilla ya incorpora una copia vectorial de cada capa, por lo que no depende de esos archivos para mostrarse. Solo necesita acceso al PNG indicado en `href`.

La composición limpia sigue el criterio HUD de separar funciones visuales: escala fina para lectura, segmentos para estado/progreso y un núcleo continuo para destacar el icono. Esto permite cambiar el PNG sin rehacer la estructura.
