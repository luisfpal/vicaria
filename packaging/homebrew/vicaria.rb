cask "vicaria" do
  arch arm: "aarch64", intel: "x64"

  version "1.2.0"
  sha256 :no_check

  url "https://github.com/luisfpal/vicaria/releases/download/v#{version}/Vicaria_#{version}_#{arch}.dmg"
  name "Vicaria"
  desc "Local-first e-book reader with highlights, diagrams, studio voices, and private AI"
  homepage "https://luisfpal.github.io/vicaria/"

  livecheck do
    url :url
    strategy :github_latest
  end

  app "Vicaria.app"

  zap trash: [
    "~/Library/Application Support/io.github.luisfpal.vicaria",
    "~/Library/Caches/io.github.luisfpal.vicaria",
    "~/Library/Preferences/io.github.luisfpal.vicaria.plist",
  ]
end
