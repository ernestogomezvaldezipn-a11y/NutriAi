export function drawHabiticaPixelAvatar(canvas, opts = {}) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const cls = opts.cls || 'warrior';
  const pet = opts.pet || 'Calabaza Base';
  const mount = opts.mount || 'Grifo dorado';

  ctx.clearRect(0, 0, 96, 96);

  // Fondo cielo y suelo según clase
  const bgMap = {
    warrior: { sky: '#c4b5fd', ground: '#6d28d9' },
    mage:    { sky: '#a5b4fc', ground: '#3730a3' },
    rogue:   { sky: '#94a3b8', ground: '#1e293b' },
    healer:  { sky: '#99f6e4', ground: '#0f766e' }
  };
  const bg = bgMap[cls] || bgMap.warrior;
  ctx.fillStyle = bg.sky;
  ctx.fillRect(0, 0, 96, 68);
  ctx.fillStyle = bg.ground;
  ctx.fillRect(0, 68, 96, 28);

  // Montura (detrás del personaje)
  if (mount === 'Grifo dorado') {
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(14, 54, 48, 20);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(10, 44, 18, 16);
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(16, 40, 26, 10); // alas
    ctx.fillStyle = '#92400e';
    ctx.fillRect(18, 74, 6, 10);
    ctx.fillRect(50, 74, 6, 10);
  } else if (mount === 'Lobo sombrío') {
    ctx.fillStyle = '#334155';
    ctx.fillRect(14, 56, 50, 18);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(10, 46, 16, 14);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(14, 50, 3, 3); // ojo brillante
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(18, 74, 6, 10);
    ctx.fillRect(52, 74, 6, 10);
  } else if (mount === 'Corcel de hueso') {
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(16, 56, 48, 16);
    ctx.fillRect(10, 42, 14, 18);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(24, 60, 4, 10);
    ctx.fillRect(34, 60, 4, 10);
    ctx.fillRect(44, 60, 4, 10);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(18, 72, 5, 12);
    ctx.fillRect(54, 72, 5, 12);
  }

  // Cabeza y cara
  ctx.fillStyle = '#fcd34d';
  ctx.fillRect(36, 22, 24, 22);
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(36, 18, 24, 8);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(42, 30, 3, 4);
  ctx.fillRect(51, 30, 3, 4);

  // Armadura y arma por clase
  if (cls === 'warrior') {
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(32, 44, 32, 24);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(32, 54, 32, 4);
    // Espada
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(68, 22, 6, 36);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(64, 52, 14, 4);
  } else if (cls === 'mage') {
    ctx.fillStyle = '#4f46e5';
    ctx.fillRect(30, 44, 36, 26);
    // Sombrero de mago
    ctx.fillStyle = '#312e81';
    ctx.fillRect(30, 14, 36, 6);
    ctx.fillRect(38, 6, 20, 10);
    // Báculo
    ctx.fillStyle = '#78350f';
    ctx.fillRect(70, 26, 4, 42);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(67, 18, 10, 10);
  } else if (cls === 'rogue') {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(32, 44, 32, 24);
    ctx.fillStyle = '#6366f1';
    ctx.fillRect(36, 44, 24, 6);
    // Dagas gemelas
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(66, 42, 4, 18);
    ctx.fillRect(26, 42, 4, 18);
  } else if (cls === 'healer') {
    ctx.fillStyle = '#10b981';
    ctx.fillRect(32, 44, 32, 24);
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(45, 48, 6, 16);
    ctx.fillRect(40, 53, 16, 6);
    // Escudo dorado
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(66, 42, 12, 18);
    ctx.fillStyle = '#fde68a';
    ctx.fillRect(69, 46, 6, 10);
  }

  // Mascota (esquina inferior izquierda)
  if (pet === 'Calabaza Base') {
    ctx.fillStyle = '#ea580c';
    ctx.fillRect(6, 70, 18, 14);
    ctx.fillStyle = '#16a34a';
    ctx.fillRect(13, 66, 4, 5);
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(10, 74, 3, 3);
    ctx.fillRect(17, 74, 3, 3);
    ctx.fillRect(11, 79, 8, 2);
  } else if (pet === 'Lobo de Hueso') {
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(6, 72, 20, 12);
    ctx.fillRect(4, 66, 10, 8);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(7, 68, 2, 2);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(8, 84, 3, 4);
    ctx.fillRect(20, 84, 3, 4);
  }
}
