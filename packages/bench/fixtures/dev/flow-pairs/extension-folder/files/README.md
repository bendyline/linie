# Sketch

A drawing app for the desktop. `src/page` runs in the window and may show drawings from anyone, so it gets no more power than
it needs. `src/main` runs with the rights of the user. They talk through `src/preload.ts`.
