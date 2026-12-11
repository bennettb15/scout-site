export function capitalizeContactName(value) {
  return String(value ?? "").replace(/\p{L}[\p{L}\p{M}]*/gu, (word) => {
    const [first, ...remainder] = Array.from(word);
    const rest = remainder.join("");
    return first.toUpperCase() + (word === word.toUpperCase() ? rest.toLowerCase() : rest);
  });
}

export function formatUsPhoneNumber(value) {
  const text = String(value ?? "").trim();
  const digits = text.replace(/\D/g, "");
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (national.length !== 10) return text;
  return `(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`;
}
