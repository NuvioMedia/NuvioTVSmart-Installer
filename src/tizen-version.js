// Tizen versions arrive as "4.0", "5.5", or with a trailing build, so only the first three numbers count.
function parseTizenVersion(value) {
  const match = String(value || "").match(/\b(\d+)(?:\.(\d+))?(?:\.(\d+))?\b/);
  if (!match) {
    return [];
  }
  return [Number(match[1]), Number(match[2] || 0), Number(match[3] || 0)];
}

function compareTizenVersions(left, right) {
  const leftParts = parseTizenVersion(left);
  const rightParts = parseTizenVersion(right);
  if (leftParts.length === 0 || rightParts.length === 0) {
    return null;
  }
  for (let index = 0; index < 3; index += 1) {
    if (leftParts[index] !== rightParts[index]) {
      return leftParts[index] > rightParts[index] ? 1 : -1;
    }
  }
  return 0;
}

module.exports = { compareTizenVersions, parseTizenVersion };
