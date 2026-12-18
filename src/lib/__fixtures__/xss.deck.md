---
deck: Deck XSS
---

## Slide 1
layout: title
Title: <script>alert(1)</script>
Subtitle: Subtitulo con "comillas" y 'apóstrofo'
Brief: Texto con backtick `codigo` y URL https://ejemplo.com como texto plano.

## Slide 2
layout: title-content
Title: Imagen y onerror
Body:
- Item con <img src=x onerror=alert(1)>
Statement: Cierre con </script> dentro del texto.
