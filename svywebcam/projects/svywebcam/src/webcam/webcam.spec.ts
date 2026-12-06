import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach, afterEach, vi, beforeAll } from 'vitest';
import { Component, Input, SimpleChange } from '@angular/core';
import { Webcam } from './webcam';
import { ServoyPublicTestingModule } from '@servoy/public';
import { WebcamModule, WebcamUtil } from 'ngx-webcam';
import { Observable } from 'rxjs';

// ---------------------------------------------------------------------------
// The real ngx-webcam component needs a camera, it is replaced by a stub with the same
// inputs. ResizeObserver and navigator.mediaDevices do not exist in jsdom and are faked.
// ---------------------------------------------------------------------------

let resizeCallback: (() => void) | undefined;
let lastObserver: { observe: any; unobserve: any; disconnect: any } | undefined;

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
    constructor(cb: () => void) {
      resizeCallback = cb;
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      lastObserver = this;
    }
  } as any;
});

@Component({ selector: 'webcam', template: '', standalone: true })
class MockWebcamComponent {
  @Input() trigger!: Observable<void>;
  @Input() width!: number;
  @Input() height!: number;
  @Input() imageQuality!: number;
  @Input() mirrorImage!: string;
  @Input() videoOptions!: MediaTrackConstraints;
  @Input() switchCamera!: Observable<boolean | string>;
}

describe('Webcam', () => {
  let component: Webcam;
  let fixture: ComponentFixture<Webcam>;
  let servoyApi: Record<string, ReturnType<typeof vi.fn>>;
  let getUserMedia: ReturnType<typeof vi.fn>;
  let trackStop: ReturnType<typeof vi.fn>;

  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  beforeEach(async () => {
    trackStop = vi.fn();
    getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: trackStop }] });
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia,
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
      writable: true,
      configurable: true,
    });
    vi.spyOn(WebcamUtil, 'getAvailableVideoInputs').mockResolvedValue([
      { deviceId: 'cam-1', kind: 'videoinput' } as MediaDeviceInfo,
      { deviceId: 'cam-2', kind: 'videoinput' } as MediaDeviceInfo,
    ]);

    await TestBed.configureTestingModule({
      imports: [Webcam, ServoyPublicTestingModule],
    })
      .overrideComponent(Webcam, {
        remove: { imports: [WebcamModule] },
        add: { imports: [MockWebcamComponent] },
      })
      .compileComponents();

    fixture = TestBed.createComponent(Webcam);
    component = fixture.componentInstance;
    servoyApi = {
      getMarkupId: vi.fn().mockReturnValue('test-id'),
      trustAsHtml: vi.fn(),
      registerComponent: vi.fn(),
      unRegisterComponent: vi.fn(),
      isInDesigner: vi.fn().mockReturnValue(false),
    };
    fixture.componentRef.setInput('servoyApi', servoyApi);
    fixture.detectChanges();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const webcamStub = () => fixture.debugElement.query(e => e.componentInstance instanceof MockWebcamComponent)?.componentInstance as MockWebcamComponent | undefined;

  /** sets the options model property like the Servoy form would, svyOnChanges then refreshes them */
  const setOptions = (options: any) => {
    component.options = options;
    component.svyOnChanges({ options: new SimpleChange(undefined, options, false) });
  };

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should return a valid native element from getNativeElement()', () => {
    expect(component.getNativeElement()).not.toBeNull();
    expect(component.getNativeElement()).toBeInstanceOf(HTMLElement);
  });

  it('renders the webcam with the markup id and passes the default options', () => {
    expect(fixture.nativeElement.querySelector('#test-id')).not.toBeNull();
    const stub = webcamStub()!;
    expect(stub).toBeDefined();
    expect(stub.mirrorImage).toBe('never');
    expect(stub.imageQuality).toBe(1);
    expect(stub.videoOptions).toEqual({});
  });

  describe('size', () => {
    it('follows the size of the element through the ResizeObserver', () => {
      const el = component.getNativeElement();
      Object.defineProperty(el, 'clientWidth', { configurable: true, value: 320 });
      Object.defineProperty(el, 'clientHeight', { configurable: true, value: 240 });
      expect(lastObserver!.observe).toHaveBeenCalledWith(el);

      resizeCallback!();
      expect(component.width()).toBe(320);
      expect(component.height()).toBe(240);
    });
  });

  describe('devices', () => {
    it('lists the video input ids and releases the probe stream', async () => {
      await flush();
      expect(getUserMedia).toHaveBeenCalledWith({ video: true });
      expect(component.getDevicesId()).toEqual(['cam-1', 'cam-2']);
      expect(trackStop).toHaveBeenCalled();
    });

    it('returns no devices when camera access fails', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      getUserMedia.mockRejectedValueOnce(new Error('NotAllowedError'));
      await (component as any).getAvailableVideoInputsId();
      expect(component.getDevicesId()).toEqual([]);
      expect(warn).toHaveBeenCalled();
    });

    it('setDeviceId switches the camera', () => {
      const next = vi.fn();
      component.switchCameraObservable.subscribe(next);
      component.setDeviceId('cam-2');
      expect(next).toHaveBeenCalledWith('cam-2');
    });
  });

  describe('capture', () => {
    it('capture triggers the webcam', () => {
      const next = vi.fn();
      component.triggerObservable.subscribe(next);
      component.capture();
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('hands the captured image data url to getBase64Data', () => {
      const handler = vi.fn();
      component.getBase64Data = handler;
      component.handleCapture({ imageAsDataUrl: 'data:image/jpeg;base64,AAAA' } as any);
      expect(handler).toHaveBeenCalledWith('data:image/jpeg;base64,AAAA');
    });

    it('ignores a capture without a getBase64Data handler', () => {
      component.getBase64Data = undefined as any;
      expect(() => component.handleCapture({ imageAsDataUrl: 'x' } as any)).not.toThrow();
    });
  });

  describe('options', () => {
    it('maps mirror, quality, scale and facingMode and re-creates the webcam', () => {
      vi.useFakeTimers();
      setOptions({ mirror: true, quality: 0.5, scale: 1.5, facingMode: 'environment' });

      expect(component.showWebCam()).toBe(false);
      expect(component.optMirror()).toBe('always');
      expect(component.optQuality()).toBe(0.5);
      expect(component.videoOptions()).toEqual({ aspectRatio: { ideal: 1.5 }, facingMode: { ideal: 'environment' } });

      vi.runAllTimers();
      expect(component.showWebCam()).toBe(true);
    });

    it('ignores an unknown facingMode and falls back to quality 1', () => {
      setOptions({ facingMode: 'sideways' });
      expect(component.optMirror()).toBe('never');
      expect(component.optQuality()).toBe(1);
      expect(component.videoOptions()).toEqual({});
    });

    it('resets to the defaults when the options are cleared', () => {
      setOptions({ mirror: true, quality: 0.3, scale: 2 });
      setOptions(null);
      expect(component.optMirror()).toBe('never');
      expect(component.optQuality()).toBe(1);
      expect(component.videoOptions()).toEqual({});
    });

    it('does nothing for other changes', () => {
      component.svyOnChanges({ styleClass: new SimpleChange(undefined, 'x', false) });
      expect(component.showWebCam()).toBe(true);
    });
  });

  describe('errors', () => {
    it('shows the access denied message when the user blocks the camera', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      component.handleInitError({ message: 'denied', mediaStreamError: { name: 'NotAllowedError' } as any });
      fixture.detectChanges();

      expect(component.errorAccessDenied()).toBe(true);
      expect(component.errors()).toEqual([]);
      expect(fixture.nativeElement.textContent).toContain('You have denied camera access.');
      expect(webcamStub()).toBeUndefined();
    });

    it('lists other init errors and hides the webcam', () => {
      component.handleInitError({ message: 'no camera', mediaStreamError: null as any });
      component.handleInitError({ message: 'still no camera', mediaStreamError: null as any });
      fixture.detectChanges();

      expect(component.errorAccessDenied()).toBe(false);
      expect(component.errors().length).toBe(2);
      expect(fixture.nativeElement.querySelectorAll('ul').length).toBe(2);
      expect(fixture.nativeElement.textContent).toContain('still no camera');
      expect(webcamStub()).toBeUndefined();
    });
  });

  describe('destroy', () => {
    it('disconnects the ResizeObserver and unregisters from the servoyApi', () => {
      const observer = lastObserver!;
      fixture.destroy();
      expect(observer.disconnect).toHaveBeenCalled();
      expect(servoyApi.unRegisterComponent).toHaveBeenCalledWith(component);
    });
  });
});
