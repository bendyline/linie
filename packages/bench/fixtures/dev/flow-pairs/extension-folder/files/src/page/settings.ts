const grid = document.querySelector<HTMLInputElement>('#grid-size');
const theme = document.querySelector<HTMLSelectElement>('#theme');

grid?.addEventListener('change', () => window.sketch.setSetting('gridSize', Number(grid.value)));
theme?.addEventListener('change', () => window.sketch.setSetting('theme', theme.value));
