/**
 * Fuzzy matching for flower names. Tolerates typos and plural forms.
 */

const SUBSTRING_SCORE = 0.9;
const FUZZY_THRESHOLD = 0.7;

function levenshteinDistance(str1: string, str2: string): number {
  const len1 = str1.length;
  const len2 = str2.length;
  const matrix: number[][] = [];

  for (let i = 0; i <= len1; i++) {
    matrix[i] = [i];
  }

  for (let j = 0; j <= len2; j++) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= len1; i++) {
    for (let j = 1; j <= len2; j++) {
      const cost = str1[i - 1] === str2[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,       // deletion
        matrix[i][j - 1] + 1,       // insertion
        matrix[i - 1][j - 1] + cost // substitution
      );
    }
  }

  return matrix[len1][len2];
}

/** Similarity in [0, 1]: edit distance relative to the longer string. */
function similarityRatio(str1: string, str2: string): number {
  const distance = levenshteinDistance(str1.toLowerCase(), str2.toLowerCase());
  const maxLength = Math.max(str1.length, str2.length);
  return maxLength === 0 ? 1 : 1 - distance / maxLength;
}

/** Lowercase and drop a plural "s" so "Roses" and "rose" compare equal. */
function normalizeFlowerName(name: string): string {
  const normalized = name.toLowerCase().trim();
  if (normalized.endsWith('ies')) {
    return normalized.slice(0, -3) + 'y'; // lilies -> lily
  }
  if (normalized.endsWith('s') && !normalized.endsWith('ss')) {
    return normalized.slice(0, -1); // roses -> rose
  }
  return normalized;
}

/**
 * Best matching flower from inventory, with a confidence score, or null.
 * An exact match returns immediately; substring matches score 0.9; otherwise
 * the similarity must reach the fuzzy threshold.
 */
export function findBestFlowerMatch(
  searchTerm: string,
  availableFlowers: string[]
): { match: string; confidence: number } | null {
  if (!searchTerm || availableFlowers.length === 0) {
    return null;
  }

  const normalizedSearch = normalizeFlowerName(searchTerm);
  // An empty term is a substring of every name; it must not match anything.
  if (!normalizedSearch) return null;
  let bestMatch: string | null = null;
  let bestScore = 0;

  for (const flower of availableFlowers) {
    const normalizedFlower = normalizeFlowerName(flower);

    if (normalizedSearch === normalizedFlower) {
      return { match: flower, confidence: 1.0 };
    }

    if (normalizedFlower.includes(normalizedSearch) || normalizedSearch.includes(normalizedFlower)) {
      if (SUBSTRING_SCORE > bestScore) {
        bestMatch = flower;
        bestScore = SUBSTRING_SCORE;
      }
      continue;
    }

    const similarity = similarityRatio(normalizedSearch, normalizedFlower);
    if (similarity > bestScore && similarity >= FUZZY_THRESHOLD) {
      bestMatch = flower;
      bestScore = similarity;
    }
  }

  return bestMatch ? { match: bestMatch, confidence: bestScore } : null;
}

/** True when two flower names are similar enough to count as the same flower. */
export function areFlowerNamesSimilar(name1: string, name2: string, threshold = 0.75): boolean {
  const normalized1 = normalizeFlowerName(name1);
  const normalized2 = normalizeFlowerName(name2);

  if (normalized1 === normalized2) {
    return true;
  }

  return similarityRatio(normalized1, normalized2) >= threshold;
}
