// Development-only browser fixture (finding R-6). Renders the production search box, chat composer, and
// assistant action cards; external-search-notice-check.cjs supplies the network, never a live geocoder.
import React from "react";
import { createRoot } from "react-dom/client";
import AsyncLocationSelect from "../../src/components/ui/AsyncLocationSelect";
import ChatInputArea from "../../src/features/chatbot/components/ChatInputArea";
import { actionLabel } from "../../src/features/chatbot/utils/actionLabel";
import "bootstrap/dist/css/bootstrap.min.css";
import "../../src/styles/legacy-base.css";
import "../../src/styles/app.css";
import "../../src/features/chatbot/chatbot.css";

const noop = () => undefined;

function Fixture() {
  return (
    <div style={{ maxWidth: 520, margin: "16px auto" }}>
      <section id="search-box"><AsyncLocationSelect onSelect={noop} /></section>
      <section id="chat" style={{ marginTop: 24 }}>
        <ChatInputArea
          pendingImage={null} pendingFile={null} onClearImage={noop} onClearFile={noop} onCameraClick={noop}
          cameraBusy={false} onFileSelected={noop} fileAccept=".png" onSend={noop}
        />
      </section>
      <section id="actions" style={{ marginTop: 24 }}>
        <div id="action-lookup">{actionLabel({ action: "select_aoi", target: "aoi.active", parameters: { query: "Kota Semarang" } } as never)}</div>
        <div id="action-quiet">{actionLabel({ type: "switch_module", module: "carbon" } as never)}</div>
      </section>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
