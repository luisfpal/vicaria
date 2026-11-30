cask "vicaria" do
  arch arm: "aarch64", intel: "x64"

  version "1.2.3"
  sha256 :no_check

  url "https://github.com/luisfpal/vicaria/releases/download/v#{version}/Vicaria_#{version}_#{arch}.dmg"
  name "Vicaria"
  desc "Local-first e-book and article reader with highlights, studio voices, and private AI"
  homepage "https://github.com/luisfpal/vicaria"

  livecheck do
    url :url
    strategy :github_latest
  end

  app "Vicaria.app"

  postflight do
    system_command "/usr/bin/xattr",
                   args: ["-dr", "com.apple.quarantine", "#{appdir}/Vicaria.app"],
                   must_succeed: false
  end

  zap trash: [
    "~/Library/Application Support/io.github.luisfpal.vicaria",
    "~/Library/Caches/io.github.luisfpal.vicaria",
    "~/Library/Preferences/io.github.luisfpal.vicaria.plist",
  ]
end
