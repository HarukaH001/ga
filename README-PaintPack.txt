Beta15.7.17 – PaintPack (PA-01)
Base: Beta15.7.16-Permet-CharKick-Fix, supplied by the project owner.

- Adds PaintPack preset, three unit variants, nine tactic cards, bilingual assets, and Custom Team entries.
- Reuses the existing unit icons; original Classic units have independent IDs and stats.
- Systematic Elimination is resolved as a Before Attack Roll Response, per the owner's instruction.
- PA-01 assets were provided by the owner; no new card artwork was generated.
- Updated asset cache version, AI choices, shared-roll AoE, and LOS inspection for the targeted area effect.
- 270 automated checks in 15 test files passed, including PA-01 tests and 150 ordered match initializations on both maps.
- Browser-based end-to-end gameplay testing was not available. Test the new Response combinations and AoE interactions before publishing.

The existing live website and original inputs were not changed.

Beta15.7.18 – HUD / Char Kick follow-up
- Scoreboard: team names now occupy their own full-width, non-wrapping row.
  VP, controller badges and optional custom team icons have a separate row.
  Overlong custom names use an ellipsis with the full name in the title.
- Char Kick: optional Skip Char Kick commits the selected Dash without dealing
  damage, with the normal TL cost (including TL0), and resolves subsequent
  movement Responses and the original continuation once. Back still changes the
  uncommitted destination. AI selection is unchanged.
- Permet Burst: LOS is retained per the card's stated Range 3 and FAQ Q.108.
- Iron-Blooded Tenacity: no change. A temporary 0 HP before the Response resolves
  is expected; accepting the Response sets HP to 1, declining resolves defeat.
- 273 automated checks in 15 test files passed, including 3 new regression checks.
  Browser gameplay and visual viewport rendering have not been tested.
