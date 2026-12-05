// Preview page: service photographs lean toward the pointer.
if (matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) {
  document.querySelectorAll('.shot figure').forEach((fig) => {
    const img = fig.querySelector('img');
    fig.addEventListener('pointermove', (e) => {
      const r = fig.getBoundingClientRect();
      img.style.setProperty('--tx', `${(((e.clientX - r.left) / r.width) - 0.5) * -14}px`);
      img.style.setProperty('--ty', `${(((e.clientY - r.top) / r.height) - 0.5) * -10}px`);
    });
    fig.addEventListener('pointerleave', () => { img.style.removeProperty('--tx'); img.style.removeProperty('--ty'); });
  });
}
