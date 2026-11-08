# Handoff: escritura directa de los campos de texto libre

## Pendiente

Implementar la escritura mediante GWT-RPC de los dos campos rich text de `#TEXTO_LIBRE`:

- `Resumen libre del currículum` (`070.010.000.000`)
- `Otros méritos de liderazgo` (`070.050.010.000`)

La lectura ya funciona con:

```bash
cvn-cli --texto-libre --direct --json
cvn-cli --texto-libre --raw
```

La interfaz de escritura propuesta es:

```bash
cvn-cli --texto-libre --add --direct \
  --texto-libre-file examples/texto-libre.json
```

El JSON debe permitir actualizar uno o ambos campos, aceptando `html` o `texto`. Si se proporciona `texto`, hay que escapar el HTML y convertir los saltos de línea a `<br>`. Nunca debe sobrescribirse un campo que no aparezca en el archivo.

## Trabajo necesario

1. Capturar en el navegador una petición real de guardado para cada campo y conservar los payloads en `captures/`.
2. Añadir `--texto-libre-file`, su carga y validación.
3. Implementar el escritor directo reutilizando los IDs y metadatos obtenidos del estado actual del servidor.
4. Añadir pruebas de validación, conversión de texto y compatibilidad exacta con las capturas.
5. Documentar el comando y el formato JSON en `README.md` y el RPC de escritura en `gwt-rpc.md`.

La operación debe ser segura de tipo lectura-modificación-escritura, conservar el HTML recibido y mantener sin cambios los comandos actuales de lectura.
