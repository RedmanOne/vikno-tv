/**
 * Drawing of the phone remote's QR code.
 */

/** Side of the drawn code on a 1920-wide screen, in pixels. */
var CODE_SIZE = 520;
/** Light border the code needs to be readable, in squares. */
var QUIET_SQUARES = 4;

/**
 * Draw a code from its rows ("1" is a dark square)
 * @param {HTMLCanvasElement} canvas
 * @param {string[]} rows
 * @param {number} [side] - wanted side in pixels
 */
export function drawCode(canvas, rows, side) {
  var squares = rows.length + QUIET_SQUARES * 2;
  var step = Math.floor((side || CODE_SIZE) / squares);
  canvas.width = canvas.height = step * squares;
  var ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  for (var row = 0; row < rows.length; row++) {
    for (var col = 0; col < rows[row].length; col++) {
      if (rows[row].charAt(col) === '1') {
        ctx.fillRect((col + QUIET_SQUARES) * step, (row + QUIET_SQUARES) * step, step, step);
      }
    }
  }
}
