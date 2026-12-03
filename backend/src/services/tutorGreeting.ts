const greetingPhrases = new Set([
  'hi',
  'hlo',
  'hello',
  'hey',
  'hi there',
  'hello there',
  'hey there',
  'good morning',
  'good afternoon',
  'good evening',
  'good day',
]);

const thanksPhrases = new Set([
  'thanks',
  'thank you',
  'thanks so much',
  'thank you so much',
  'thanks very much',
  'thank you very much',
]);

/** Returns a deterministic reply only for messages that contain no course question. */
export function tutorGreeting(message: string): string | null {
  const parts = message
    .trim()
    .toLocaleLowerCase()
    .split(/[.!?,;]+/)
    .map(part => part.trim().replace(/\s+/g, ' '))
    .filter(Boolean);

  if (!parts.length || parts.some(part => !greetingPhrases.has(part) && !thanksPhrases.has(part))) {
    return null;
  }

  if (parts.every(part => thanksPhrases.has(part))) {
    return "You're welcome! Ask me whenever you'd like to explore another course concept.";
  }

  return "Hi! I'm here to help you with this course. What would you like to learn?";
}
