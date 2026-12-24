{ pkgs, ... }:
let
  # nixpkgs' ICU carries 2026a, from before Alberta stopped changing its clocks.
  # Drop this pin once nixpkgs' ICU has 2026f or newer.
  icuTimeZones = pkgs.fetchFromGitHub {
    owner = "unicode-org";
    repo = "icu-data";
    rev = "6eac2f4d349d9f4a0825103bb41845d8e5ab7add";
    sparseCheckout = [ "tzdata/icunew/2026f/44/le" ];
    hash = "sha256-1esVALL252zQSFlQfl3HJLp4OCkA0paMsKUhObrGpVM=";
  };
in
{
  env.ICU_TIMEZONE_FILES_DIR = "${icuTimeZones}/tzdata/icunew/2026f/44/le";

  packages = [
    pkgs.git-lfs
    pkgs.supabase-cli
    # psql for `pnpm db:test` (ADR 0018).
    pkgs.postgresql_17
  ];

  languages = {
    # devenv.sh/languages/javascript/
    javascript = {
      enable = true;
      package = pkgs.nodejs_22;

      pnpm.enable = true;
    };

    # devenv.sh/languages/typescript/
    typescript.enable = true;
  };

  dotenv.enable = true;

  # Screenshots under docs/ are stored with Git LFS (docs/design/README.md).
  enterShell = ''
    git rev-parse --git-dir >/dev/null 2>&1 && git lfs install --local >/dev/null
  '';

  # Formatters run on staged files at commit time. Prettier uses the repo's
  # pinned version so the hook agrees with `pnpm check`.
  git-hooks.hooks = {
    nixfmt.enable = true;
    prettier = {
      enable = true;
      settings.binPath = "./node_modules/.bin/prettier";
    };
  };
}
