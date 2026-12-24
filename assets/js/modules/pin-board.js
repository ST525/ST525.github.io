// Pinterest-style board: pack pins into flex columns.
// Avoids CSS multi-column, where hover transforms can make items vanish.
// Each pin may carry --pin-scale (width as a share of the column) and
// --pin-ratio (height / width); together they give its height in column
// widths, so the columns can be balanced before any image has loaded.
export function initPinBoard() {
  document.querySelectorAll('[data-pin-board]').forEach(function (board) {
    const pins = Array.from(board.querySelectorAll('.pin'));
    if (!pins.length) return;
    const weights = pins.map(pinHeight);
    let count = 0;

    function layout() {
      const cols = parseInt(getComputedStyle(board).getPropertyValue('--cols'), 10) || 1;
      if (cols === count) return;
      count = cols;
      const columns = [];
      for (let i = 0; i < cols; i++) {
        const col = document.createElement('div');
        col.className = 'pin-col';
        columns.push(col);
      }
      assign(weights, cols).forEach(function (c, i) {
        columns[c].appendChild(pins[i]);
      });
      board.replaceChildren.apply(board, columns);
      board.classList.add('is-masonry');
    }

    layout();
    window.addEventListener('resize', layout);
  });
}

function pinHeight(pin) {
  const scale = parseFloat(pin.style.getPropertyValue('--pin-scale')) || 1;
  const ratio = parseFloat(pin.style.getPropertyValue('--pin-ratio')) || 1;
  return scale * ratio;
}

// Column index per pin. Small boards are solved exactly for the lowest
// tallest column (ties go to the layout closest to reading order);
// larger ones fall back to shortest-column-first.
function assign(weights, cols) {
  const n = weights.length;
  if (cols < 2) return weights.map(function () { return 0; });
  if (Math.pow(cols, n) > 60000) return greedy(weights, cols);

  let best = null;
  let bestMax = Infinity;
  let bestDrift = Infinity;
  const pick = new Array(n);
  const heights = new Array(cols).fill(0);
  const counts = new Array(cols).fill(0);

  (function search(i, drift) {
    if (i === n) {
      const max = Math.max.apply(null, heights);
      if (max < bestMax - 1e-9 || (Math.abs(max - bestMax) < 1e-9 && drift < bestDrift)) {
        bestMax = max;
        bestDrift = drift;
        best = pick.slice();
      }
      return;
    }
    for (let c = 0; c < cols; c++) {
      if (heights[c] + weights[i] > bestMax + 1e-9) continue;
      // Drift: how far the pin lands from where reading order would put it.
      const d = Math.abs(counts[c] * cols + c - i);
      pick[i] = c;
      heights[c] += weights[i];
      counts[c] += 1;
      search(i + 1, drift + d);
      heights[c] -= weights[i];
      counts[c] -= 1;
    }
  })(0, 0);

  return best || greedy(weights, cols);
}

function greedy(weights, cols) {
  const heights = new Array(cols).fill(0);
  return weights.map(function (w) {
    let c = 0;
    for (let k = 1; k < cols; k++) if (heights[k] < heights[c]) c = k;
    heights[c] += w;
    return c;
  });
}
