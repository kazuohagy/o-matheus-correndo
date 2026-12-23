import * as THREE from 'three';
import { nameSprite } from './textures';

/** boneco dos outros jogadores / bots: corpo, lanterna visível e nome flutuante */
export class PlayerAvatar {
  root = new THREE.Group();
  body = new THREE.Group();
  beam: THREE.Mesh;
  light: THREE.SpotLight | null = null;
  private legs: THREE.Object3D[] = [];
  private phase = 0;
  private flashlightHolder = new THREE.Group();
  private label: THREE.Sprite;

  constructor(name: string, color: string, isBot: boolean) {
    const col = new THREE.Color(color);
    const jacket = new THREE.MeshStandardMaterial({ color: col, roughness: 0.8 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1d1d24, roughness: 0.9 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xd6a47f, roughness: 0.8 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.5, 4, 10), jacket);
    torso.position.y = 1.15;
    this.body.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10), skin);
    head.position.y = 1.65;
    this.body.add(head);
    for (const sx of [-0.12, 0.12]) {
      const leg = new THREE.Group();
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.75, 8), dark);
      m.position.y = -0.37;
      leg.add(m);
      leg.position.set(sx, 0.78, 0);
      this.body.add(leg);
      this.legs.push(leg);
    }
    // lanterna na mão
    const torch = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.22, 8), dark);
    torch.rotation.x = Math.PI / 2;
    this.flashlightHolder.add(torch);
    this.flashlightHolder.position.set(0.25, 1.3, 0.25);
    this.body.add(this.flashlightHolder);
    // feixe de luz visível no escuro
    const beamGeo = new THREE.ConeGeometry(1.6, 7, 20, 1, true);
    beamGeo.translate(0, -3.5, 0);
    beamGeo.rotateX(-Math.PI / 2);
    this.beam = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({
        color: 0xfff1c4,
        transparent: true,
        opacity: 0.07,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.beam.position.z = 0.1;
    this.flashlightHolder.add(this.beam);
    this.root.add(this.body);
    this.label = nameSprite(isBot ? `🤖 ${name}` : name, color);
    this.label.position.y = 2.15;
    this.root.add(this.label);
  }

  attachLight(light: THREE.SpotLight) {
    this.light = light;
    this.flashlightHolder.add(light);
    light.position.set(0, 0, 0.12);
    this.flashlightHolder.add(light.target);
    light.target.position.set(0, 0, 5);
  }

  update(dt: number, moving: number, pitch: number, flash: boolean, status: number) {
    this.phase += dt * moving * 2.2;
    const s = Math.sin(this.phase);
    this.legs[0].rotation.x = s * 0.6 * Math.min(1, moving / 3);
    this.legs[1].rotation.x = -s * 0.6 * Math.min(1, moving / 3);
    this.flashlightHolder.rotation.x = -pitch;
    const down = status === 1;
    this.body.rotation.x = THREE.MathUtils.lerp(this.body.rotation.x, down ? -Math.PI / 2 : 0, 1 - Math.exp(-dt * 6));
    this.body.position.y = down ? 0.25 : 0;
    this.beam.visible = flash && !down;
    if (this.light) this.light.intensity = flash && !down ? 9 : 0;
    this.root.visible = status !== 2;
    (this.label.material as THREE.SpriteMaterial).opacity = down ? 0.5 + 0.5 * Math.sin(performance.now() / 150) : 1;
  }

  dispose() {
    this.root.removeFromParent();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
  }
}
