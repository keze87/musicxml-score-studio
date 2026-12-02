\version "2.24.0"

\header {
  title = "Groove del Mate"
  composer = "Carpincho Trio"
}

\score {
  \new DrumStaff {
    \time 4/4
    \tempo 4 = 110
    \mark \markup { \box "Intro" }
    \drummode {
      <bd hh>8 hh <sn hh> hh <bd hh>8 hh <sn hh> hh |
      <bd cymc>4 sn tomh toml |
    }
  }
}
