# SF2e Get ’Em!

Automates the envoy’s **Get ’Em!** action in Starfinder Second Edition for Foundry VTT.

## Install

Requires Foundry VTT 14 and the Starfinder Second Edition system (SF2e) 1.7.1 or later.

1. From Foundry’s Setup screen, open **Add-on Modules** and click **Install Module**.
2. Paste this URL into the **Manifest URL** field and click **Install**.

   ```text
   https://github.com/Nuku/sf2e-get-em/releases/latest/download/module.json
   ```

3. Launch your SF2e world and enable **SF2e Get ’Em!** under **Game Settings → Manage Modules**.

For manual installation, download the named module ZIP from the [latest release](https://github.com/Nuku/sf2e-get-em/releases/latest). Create a `sf2e-get-em` folder under Foundry’s `Data/modules` directory and extract the ZIP contents into that folder. The manifest should be at `Data/modules/sf2e-get-em/module.json`.

## Use Get ’Em!

1. Target one enemy within 60 feet of the envoy. Foundry warns you if a valid target is missing.
2. Click **Use** on the envoy’s **Get ’Em!** action.
3. Choose **Get ’Em! (1 action)** or **Lead by Example (2 actions)**. The choice applies to every copy of the effect.

Foundry applies **Effect: Get ’Em!** to the envoy and allies with scene tokens within 60 feet of the envoy. Each copy marks the selected enemy and records the initiating envoy as its source. The SF2e effect uses that source for damage scaling and expires at the start of the envoy’s next turn. Set the actors’ alliances in SF2e so the module can identify allies and enemies.

The module starts from the **Use** button on the actor sheet, including the replacement button from PF2e Toolbelt. If SF2e or another add-on applies the envoy's self-effect directly, the module also uses that effect's enemy mark and Lead by Example choice to apply the ally copies. Foundry confirms how many allies received the effect.

For **Lead by Example**, roll the envoy’s Strike normally, then turn off the effect’s initial Strike toggle to switch to the subsequent-Strike bonus.

If a player lacks ownership of any recipient, an active GM must be viewing the same scene. If application fails, click **Apply Effect** on the chat card to retry. The card retains the target and choice after the prompt is answered.

## Troubleshoot missing allies

1. Enable **Debug logging** under **Configure Settings → Module Settings → SF2e Get ’Em!** on the initiating player's client. If a GM handles effect creation, enable it on their client too.
2. Target an enemy and use **Get ’Em!** once.
3. Open the developer console and run this command to copy the report.

   ```js
   copy(game.modules.get("sf2e-get-em").api.getDebugLog())
   ```

The report records the latest 100 events on that client, including action detection, each token's alliance and measured distance, and effect creation results. The console also shows individual entries prefixed with `[sf2e-get-em]`.
