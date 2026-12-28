import * as THREE from "../../vendor/three.module.min.js";

/**
 * Unified single-pass gas + absorptive dust + pinpoint star particle shader.
 * Uses premultiplied-alpha CustomBlending (One, OneMinusSrcAlpha):
 *  - Stars (aType < -0.5): crisp circular pinpoint stars
 *  - Gas (-0.5 <= aType < 0.5): rotated, anisotropic wispy FBM filaments + HDR knee
 *  - Dust (aType >= 0.5): rotated, wispy absorptive dust clouds
 */
export function makeUnifiedNebulaMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexColors: true,
    uniforms: {
      uTime: { value: 0 },
      uViewportHeight: { value: window.innerHeight * Math.min(window.devicePixelRatio, 2) },
      uSizeMul: { value: 1.0 },
      uLodGain: { value: 1.0 },
      uOpacity: { value: 1.0 },
      uAbsorption: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aSeed;
      attribute float aAlpha;
      attribute float aType;
      attribute float aAngle;

      varying vec3 vColor;
      varying float vSeed;
      varying float vAlpha;
      varying float vType;
      varying float vAngle;
      varying float vAreaAtten;

      uniform float uViewportHeight;
      uniform float uSizeMul;

      #include <common>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vColor = color;
        vSeed = aSeed;
        vAlpha = aAlpha;
        vType = aType;
        vAngle = aAngle;

        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1e-5, -mvPosition.z);
        float projScale = uViewportHeight * projectionMatrix[1][1] * 0.5;
        float maxPt = vType < -0.5 ? 16.0 : (vType > 0.5 ? 42.0 : 34.0);
        float rawPt = (aSize * uSizeMul * projScale) / dist;
        gl_PointSize = clamp(rawPt, 1.2, maxPt);
        // Conserve energy when gl_PointSize is clamped at the 1.2 px floor
        vAreaAtten = vType < -0.5 ? 1.0 : clamp((rawPt * rawPt) / 1.44, 0.03, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vSeed;
      varying float vAlpha;
      varying float vType;
      varying float vAngle;
      varying float vAreaAtten;

      uniform float uTime;
      uniform float uLodGain;
      uniform float uOpacity;
      uniform float uAbsorption;

      #include <logdepthbuf_pars_fragment>

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm2(vec2 p) {
        return 0.65 * noise2(p) + 0.35 * noise2(p * 2.13 + 7.1);
      }

      void main() {
        #include <logdepthbuf_fragment>
        vec2 uv = gl_PointCoord - vec2(0.5);

        // Crisp circular pinpoint stars (Trapezium, central white dwarfs, etc.)
        if (vType < -0.5) {
          float r2 = dot(uv, uv) * 4.0;
          if (r2 > 1.0) discard;
          float star = exp(-r2 * 14.0) + exp(-r2 * 4.5) * 0.18;
          float fade = 1.0 - smoothstep(0.65, 1.0, r2);
          vec3 col = vColor * star * fade * vAlpha * uOpacity;
          col = col / (1.0 + col * 0.45);
          gl_FragColor = vec4(col, 0.0);
          return;
        }

        // Rotate sprite & apply anisotropic elongation for organic filaments
        float ca = cos(vAngle);
        float sa = sin(vAngle);
        vec2 ruv = vec2(ca * uv.x - sa * uv.y, sa * uv.x + ca * uv.y);
        vec2 suv = vec2(ruv.x * 0.72, ruv.y * 1.42);
        float r2 = dot(suv, suv) * 4.0;
        if (r2 > 1.0) discard;

        float wisp = fbm2(suv * 3.8 + vec2(vSeed, vSeed * 0.37));
        float organic = smoothstep(0.14, 0.86, wisp);

        if (vType >= 0.5) {
          // Feathery absorptive dark dust
          float shape = exp(-r2 * 2.2) * (1.0 - smoothstep(0.50, 1.0, r2));
          float a = clamp(shape * (0.45 + 0.75 * organic) * vAlpha * uOpacity * uAbsorption, 0.0, 0.94);
          gl_FragColor = vec4(vColor * a, a);
        } else {
          // Soft wispy gas filament + fine ionization knot dots with HDR knee compression
          float knotNoise = noise2(suv * 11.5 + vec2(vSeed * 1.7, vSeed * 0.91));
          float knots = pow(knotNoise, 4.0) * 0.65;
          float body = exp(-r2 * 2.6) * 0.62 + exp(-r2 * 6.5) * 0.48;
          float fade = 1.0 - smoothstep(0.46, 1.0, r2);
          float shimmer = 0.95 + 0.05 * sin(uTime * 0.85 + vSeed);

          float alpha = body * fade * (0.32 + 0.82 * organic + knots) * vAlpha * uOpacity * shimmer * vAreaAtten;
          vec3 col = vColor * alpha * uLodGain;
          col = col / (1.0 + col * 0.65);
          gl_FragColor = vec4(col, 0.0);
        }
      }
    `,
  });
}

/**
 * Lightweight Galactic Far-View Impostor.
 * Supports both additive luminous nebulae and alpha-absorptive dark nebulae.
 */
export function makeFarImpostorMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: {},
    vertexShader: /* glsl */ `
      attribute vec3 aColorA;
      attribute vec3 aColorB;
      attribute float aFade;
      attribute float aIsDark;
      varying vec2 vUv;
      varying vec3 vColorA;
      varying vec3 vColorB;
      varying float vFade;
      varying float vIsDark;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vUv = uv;
        vColorA = aColorA;
        vColorB = aColorB;
        vFade = aFade;
        vIsDark = aIsDark;
        vec4 worldCenter = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float scaleX = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
        vec4 mvCenter = viewMatrix * worldCenter;
        mvCenter.xy += position.xy * scaleX;
        gl_Position = projectionMatrix * mvCenter;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vColorA;
      varying vec3 vColorB;
      varying float vFade;
      varying float vIsDark;
      #include <logdepthbuf_pars_fragment>

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      float fbm2(vec2 p) {
        return 0.65 * noise2(p) + 0.35 * noise2(p * 2.17 + 5.3);
      }

      void main() {
        #include <logdepthbuf_fragment>
        if (vFade <= 0.005) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float seed = dot(vColorA, vec3(13.7, 29.3, 7.1)) + dot(vColorB, vec3(5.3, 17.9, 23.1));
        float wisp = fbm2(p * 3.4 + vec2(seed, seed * 0.43));
        float knots = vIsDark > 0.5 ? 0.0 : pow(noise2(p * 13.5 + vec2(seed * 1.9, seed * 0.7)), 5.0) * 0.55;
        float g = exp(-r2 * 4.4) * (1.0 - smoothstep(0.60, 1.0, r2)) * (0.55 + 0.85 * wisp + knots);
        vec3 col = mix(vColorB, vColorA, smoothstep(0.0, 0.7, sqrt(r2)));
        float a = clamp(g * vFade, 0.0, 0.95);
        gl_FragColor = vIsDark > 0.5 ? vec4(col * a, a) : vec4(col * a, 0.0);
      }
    `,
  });
}
