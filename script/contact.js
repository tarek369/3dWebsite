// Contact Page JavaScript - with translation support

// Initialize animations on page load
function initContactAnimations() {
  const animatedElements = document.querySelectorAll('[data-contact-animate]');
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('animate');
        observer.unobserve(entry.target);
      }
    });
  }, {
    root: null,
    threshold: 0.2,
    rootMargin: '0px'
  });
  
  animatedElements.forEach(element => {
    observer.observe(element);
  });
}

// Look up a translated string in the visitor's language
function contactText(key, fallback) {
  const lang = localStorage.getItem('lang') || 'en';
  const translations = window.translations;
  return (translations && translations[lang] && translations[lang][key]) || fallback;
}

// Form submission handler: posts to api/contact.js and reports success only when the server confirms it
function initContactForm() {
  const form = document.getElementById('contactForm');
  const successMessage = document.getElementById('formSuccess');
  const errorMessage = document.getElementById('formError');
  const submitLabel = document.getElementById('submitLabel');
  
  if (!form) return;
  
  const openedAt = Date.now();
  
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const submitBtn = form.querySelector('.submit-btn');
    submitBtn.disabled = true;
    errorMessage.hidden = true;
    submitLabel.textContent = contactText('contact.sending', 'Sending...');
    
    try {
      const response = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...Object.fromEntries(new FormData(form)),
          elapsed: Date.now() - openedAt
        }),
        signal: AbortSignal.timeout(30000)
      });
      const result = await response.json();
      if (!response.ok || result.ok !== true) {
        throw new Error(`Contact form rejected (${response.status})`);
      }
      
      form.style.display = 'none';
      successMessage.classList.add('show');
      successMessage.focus();
      
    } catch (error) {
      // Keep what the visitor typed, and offer the email address as a way out
      const email = document.createElement('a');
      email.href = 'mailto:contact@3dxenon.com';
      email.textContent = 'contact@3dxenon.com';
      errorMessage.replaceChildren(
        contactText('contact.error', 'There was an error sending your message. Please try again or contact us directly via email.'),
        ' ',
        email
      );
      errorMessage.hidden = false;
      submitBtn.disabled = false;
      submitLabel.textContent = contactText('contact.send', 'Send enquiry');
    }
  });
}

// Form validation
function initFormValidation() {
  const inputs = document.querySelectorAll('.contact-form input, .contact-form textarea');
  
  inputs.forEach(input => {
    // Real-time validation
    input.addEventListener('blur', () => {
      validateField(input);
    });
    
    // Clear error on focus
    input.addEventListener('focus', () => {
      input.style.borderColor = 'rgba(255, 255, 255, 0.1)';
    });
  });
}

function validateField(field) {
  const value = field.value.trim();
  
  if (field.hasAttribute('required') && !value) {
    field.style.borderColor = '#ff4444';
    return false;
  }
  
  if (field.type === 'email' && value) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(value)) {
      field.style.borderColor = '#ff4444';
      return false;
    }
  }
  
  field.style.borderColor = '#04e3b2';
  return true;
}

// Smooth scroll for navigation links
function initSmoothScroll() {
  document.querySelectorAll('a[href^="#"]').forEach(anchor => {
    anchor.addEventListener('click', function (e) {
      e.preventDefault();
      const target = document.querySelector(this.getAttribute('href'));
      if (target) {
        target.scrollIntoView({
          behavior: 'smooth',
          block: 'start'
        });
      }
    });
  });
}

// Initialize all functions
document.addEventListener('DOMContentLoaded', () => {
  initContactAnimations();
  initContactForm();
  initFormValidation();
  initSmoothScroll();
  
  window.scrollTo(0, 0);
});

// Optional: Add loading state
window.addEventListener('load', () => {
  document.body.classList.add('loaded');
});

// Update form placeholders when language changes
window.addEventListener('langChanged', (e) => {
  const lang = e.detail.lang;
  const translations = window.translations;
  
  if (translations && translations[lang]) {
    const nameInput = document.getElementById('name');
    const emailInput = document.getElementById('email');
    const phoneInput = document.getElementById('phone');
    const messageInput = document.getElementById('message');
    
    if (nameInput && translations[lang]['form.name.placeholder']) {
      nameInput.placeholder = translations[lang]['form.name.placeholder'];
    }
    if (emailInput && translations[lang]['form.email.placeholder']) {
      emailInput.placeholder = translations[lang]['form.email.placeholder'];
    }
    if (phoneInput && translations[lang]['form.phone.placeholder']) {
      phoneInput.placeholder = translations[lang]['form.phone.placeholder'];
    }
    if (messageInput && translations[lang]['form.message.placeholder']) {
      messageInput.placeholder = translations[lang]['form.message.placeholder'];
    }
  }
});