import { describe, expect, it } from "vitest";
import { parseStationListXml } from "./kb-stations";

const SAMPLE = `<?xml version="1.0"?>
<StationList xmlns="http://nationalrail.co.uk/xml/station">
  <Station>
    <CrsCode>MAN</CrsCode>
    <Name>Manchester Piccadilly</Name>
    <Longitude>-2.228977818</Longitude>
    <Latitude>53.47671998</Latitude>
    <StationOperator>NR</StationOperator>
  </Station>
  <Station>
    <CrsCode>EUS</CrsCode>
    <Name>London Euston</Name>
    <Longitude>-0.134</Longitude>
    <Latitude>51.528</Latitude>
    <StationOperator>VT</StationOperator>
  </Station>
</StationList>`;

describe("parseStationListXml", () => {
  it("parses station list blocks", () => {
    const stations = parseStationListXml(SAMPLE);
    expect(stations).toHaveLength(2);
    expect(stations[0]?.crs).toBe("MAN");
    expect(stations[0]?.lat).toBeCloseTo(53.477, 2);
  });

  it("parses single station document", () => {
    const single = `<?xml version="1.0"?><StationV4.0 xmlns="http://nationalrail.co.uk/xml/station">
      <CrsCode>SHR</CrsCode><Name>Shrewsbury</Name><Longitude>-2.749</Longitude><Latitude>52.711</Latitude>
    </StationV4.0>`;
    const stations = parseStationListXml(single);
    expect(stations).toHaveLength(1);
    expect(stations[0]?.crs).toBe("SHR");
  });
});
