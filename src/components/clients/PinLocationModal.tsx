import { useState } from 'react'
import { MapPin } from 'lucide-react'

import { Btn, Modal } from '#/components/crm/ui'
import { MapView } from '#/components/map/MapView'

/** Calgary, [west, south, east, north]. */
const CALGARY_BOUNDS: [number, number, number, number] = [
  -114.32, 50.84, -113.86, 51.21,
]

export type PinPoint = { lon: number; lat: number }

/**
 * A map to click where a property is, for addresses the geocoder can't find.
 * Starts on the property's current point when it has one.
 */
export default function PinLocationModal({
  address,
  initial,
  saving,
  onSave,
  onClose,
}: {
  /** One line, shown in the title. */
  address: string
  initial: PinPoint | null
  saving: boolean
  /** Resolves false when the save failed; the modal stays open. */
  onSave: (point: PinPoint) => Promise<boolean>
  onClose: () => void
}) {
  const [pin, setPin] = useState<PinPoint | null>(initial)
  // Framed once; dropping a pin doesn't move the map.
  const [frame] = useState<[number, number, number, number]>(() =>
    initial
      ? [
          initial.lon - 0.01,
          initial.lat - 0.006,
          initial.lon + 0.01,
          initial.lat + 0.006,
        ]
      : CALGARY_BOUNDS,
  )

  return (
    <Modal
      open
      onClose={onClose}
      width={720}
      title="Drop a pin"
      subtitle={address}
      footer={
        <>
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn
            icon={MapPin}
            disabled={!pin || saving}
            onClick={() => {
              if (!pin) return
              void onSave(pin).then((ok) => ok && onClose())
            }}
          >
            {saving ? 'Saving…' : 'Save pin'}
          </Btn>
        </>
      }
    >
      <p className="mb-3 text-sm text-(--ink-2)">
        Click the spot where the property is. Zoom in for accuracy. The pin
        stays until the address changes.
      </p>
      <MapView
        label="Map to place the property"
        className="h-[420px] w-full"
        style={{ height: 420 }}
        frameBounds={frame}
        stops={
          pin
            ? [
                {
                  id: 'pin',
                  position: pin,
                  label: '',
                  title: 'Property location',
                },
              ]
            : []
        }
        onReady={(map) => {
          // Loaded on demand: OpenLayers only ever runs in the browser.
          void import('ol/proj').then(({ toLonLat }) => {
            map.on('singleclick', (e) => {
              const [lon, lat] = toLonLat(e.coordinate)
              setPin({
                lon: Math.round(lon * 1e6) / 1e6,
                lat: Math.round(lat * 1e6) / 1e6,
              })
            })
          })
        }}
      />
      <p className="mt-2 text-xs text-(--ink-3)" aria-live="polite">
        {pin
          ? `Pinned at ${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}`
          : 'No pin yet.'}
      </p>
    </Modal>
  )
}
