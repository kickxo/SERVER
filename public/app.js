const verifyBtn = document.getElementById("verifyBtn");
const codeInput = document.getElementById("codeInput");
const message = document.getElementById("message");

if (verifyBtn && codeInput) {
  verifyBtn.addEventListener("click", async () => {
    const answer = codeInput.value.trim();

    try {
      const res = await fetch("/api/verify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ answer })
      });

      const data = await res.json();

      if (data.success) {
        location.href = "/dashboard";
      } else {
        message.textContent =
          "Incorrect answer. Try again.";
        codeInput.value = "";
      }
    } catch (err) {
      console.error(err);

      message.textContent =
        "Server error. Please try again.";
    }
  });
}