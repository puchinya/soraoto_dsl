# Example Singer

An instrument that sings the words under its notes. Its renderer makes each phrase before it is heard.

```soraoto
track Voice {
  sound: Singer { tension: 0.6 }
  melody { C4:1 D4:1 E4:2 }
  lyrics { "さく ら" }
}
```

A phrase ends at `|` in the words or at a rest of 0.2 seconds. `level` works at once, `tension` makes the phrase again.

Each consonant and the vowel after it are phonemes that can move: `c4{ phoneme_offsets: [-30ms, 10ms] }`.

Kanji without a reading cannot be sung. Such a note is silent, and the renderer says so with `unread`.
