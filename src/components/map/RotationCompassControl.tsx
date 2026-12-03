import { useEffect } from "react";
import L from "leaflet";
import { useMap } from "react-leaflet";
import "./RotationCompassControl.css";

const COMPASS_HELP = "Putar peta dengan dua jari, Shift + gulir, atau seret dengan klik kanan. Klik kompas untuk kembali ke utara.";

/** Persistent compass: its needle follows the map bearing and resets north on click. */
export default function RotationCompassControl() {
  const map = useMap();

  useEffect(() => {
    const control = L.control.rotate({
      position: "topleft",
      behavior: "reset",
      closeOnZeroBearing: false,
    });
    control.addTo(map);

    const button = control.getContainer()?.querySelector<HTMLAnchorElement>("a");
    if (button) {
      button.title = COMPASS_HELP;
      button.setAttribute("aria-label", COMPASS_HELP);
    }

    return () => {
      map.removeControl(control);
    };
  }, [map]);

  return null;
}
