# Límites departamentales y provinciales del mapa público

Los archivos GeoJSON de esta carpeta proceden de las capas del INEI publicadas mediante su WFS de Interoperabilidad. Se obtuvieron el 14 de octubre de 2026 de la [copia reproducible de Rodas](https://github.com/Rodasluis/Peru-maps), que documenta la descarga, la validación y la simplificación topológica a 100 m para uso web.

- `departamento_simplificado.geojson`: 25 departamentos. SHA-256: `0960EF2EFF7E07739B8BC83B34428CC1378066AB740507D2F5934D9234903460`.
- `provincia_simplificado.geojson`: 196 provincias. SHA-256: `6ADCB9AAD9F74F89F4A72049D076BA4AE52A11DD67097EEFF71B6EC0EBE5F09D`.

El script `scripts/build-peru-admin-map.mjs` proyecta ambas capas al mismo sistema SVG, verifica los conteos y la relación UBIGEO departamento–provincia, y genera los archivos independientes en `public/geography/provinces/`. Ejecutarlo con `node scripts/build-peru-admin-map.mjs` después de actualizar las fuentes.

Las geometrías son límites **cartográficos referenciales**; el SVG refleja las demarcaciones publicadas por el INEI a la escala de esta interfaz, pero no sustituye los límites legalmente reconocidos para catastro, deslindes ni actos administrativos.
