# Kept out of SKILL.md because Claude Code replaces $1 and $2 in a skill's text with the arguments it was run with.
{ r[NR]=$1; s[NR]=$2; t+=$2 }
END {
  w=length("Round " r[NR]); m=length(int(t/60)); if (m<2) m=2
  for (i=1; i<=NR; i++) printf "- %-*s: %*d min %2d sec\n", w, "Round " r[i], m, s[i]/60, s[i]%60
  printf "- %-*s: %*d min %2d sec\n", w, "Total", m, t/60, t%60
}
