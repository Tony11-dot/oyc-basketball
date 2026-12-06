// Passwords that are long enough for the 10-character minimum but still the first things
// anyone tries. Compared in lower case with spaces removed (see passwordProblem).
export const COMMON_LONG_PASSWORDS: ReadonlySet<string> = new Set([
  "1234567890", "12345678910", "123456789012", "0987654321", "1234512345", "1q2w3e4r5t", "1qaz2wsx3edc",
  "qwertyuiop", "qwertyuiop1", "qwerty1234", "qwerty12345", "qwertyuiop123", "asdfghjkl1", "zxcvbnm123",
  "password12", "password123", "password1234", "password12345", "passw0rd123", "p@ssw0rd123", "p@ssword12",
  "iloveyou12", "iloveyou123", "welcome123", "welcome1234", "letmein123", "letmein1234", "trustno1234",
  "administrator", "administrator1", "admin12345", "admin123456", "admin@12345", "adminadmin", "adminpassword",
  "changeme123", "changeme1234", "football123", "basketball1", "basketball12", "basketball123", "baseball123",
  "monkey1234", "dragon1234", "sunshine123", "princess123", "superman123", "abcd123456", "abcdefghij",
  "abc1234567", "test123456", "testtest12", "default1234", "secret1234", "master1234", "login12345",
  "internet123", "computer123", "whatever123", "freedom123", "shalom1234", "israel1234", "nazareth123",
]);

// Words nobody should build a password from: what is left after taking out digits and
// symbols is compared to this list (also when the word is repeated, "adminadmin").
export const BANNED_WORDS: readonly string[] = [
  "password", "passwort", "passw0rd", "admin", "administrator", "root", "letmein", "welcome", "qwerty", "iloveyou",
  "secret", "changeme", "login", "master", "basketball", "football", "orthodox", "nazareth", "club",
  "oyc", "oba", "oycnazareth", "obanazareth", "orthodoxbasketballclub", "orthodoxbasketball", "obaclub", "oycclub",
  "nazarethbasketball", "obabasketball", "oycbasketball", "adminoyc", "adminoba",
];
