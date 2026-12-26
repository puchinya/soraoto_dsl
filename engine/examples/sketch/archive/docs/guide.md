# Example Sketch

An instrument with one wave of 32 samples. Write the wave in the state:

```soraoto
sound: Sketch {
  level: 0.2
  state { wave: [0.0, 0.2, 0.4, 0.6, 0.8, 1.0, 0.8, 0.6, 0.4, 0.2, 0.0, -0.2, -0.4, -0.6, -0.8, -1.0, -0.8, -0.6, -0.4, -0.2, 0.0, 0.2, 0.4, 0.6, 0.8, 1.0, 0.8, 0.6, 0.4, 0.2, 0.0, -0.2] }
}
```

Smooth lists sound soft. A jump between two neighbours adds brightness.
